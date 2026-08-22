/**
 * dsh-obsidian-workbench — host 插件入口。
 * Obsidian 研究工作台：Vault 授权/只读浏览/全文检索/引用/受控回写。
 * 装配：tools + settings + webServer + agents + approval 五类服务。
 */
import type { Context } from '@deepseek-ai/cordis'
import type { SettingsNamespace, SettingsScope } from '@deepseek-ai/dsh-settings'
import type { ApprovalOutcome, ApprovalRequest, ApprovalService } from '@deepseek-ai/dsh-user-approval'
import { Config, SETTINGS_NAMESPACE } from './vault/config.js'
import type { WorkbenchConfig } from './vault/config.js'
import { VaultService } from './vault/service.js'
import { ContextBus, renderContextForSession, consumeAtStep } from './vault/context-bus.js'
import { HudBridgeService } from './vault/hud-bridge.js'
import { registerObsidianTools } from './vault/tools.js'
import { registerWebRoutes } from './vault/web.js'

export const name = 'obsidian-workbench'

function unmatchedApprovalId(events: readonly any[], callId: unknown): string {
  const decided = new Set<string>()
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (event?.type === 'approval/decided') {
      decided.add(String(event.data?.id ?? ''))
      continue
    }
    if (event?.type !== 'approval/asked') continue
    const id = String(event.data?.id ?? '')
    if (!id || decided.has(id)) continue
    if ((callId ?? null) !== (event.data?.callId ?? null)) continue
    return id
  }
  return ''
}

export function apply(ctx: Context): void {
  // 会话级上下文注入：systemPrompt section 渲染待注入笔记（模型必然可见），
  // agent/pre-step 第 1 步消费队列（副作用通道可靠，返回值通道经实测不可靠）。
  const bus = new ContextBus()
  const bridge = new HudBridgeService()
  const offSessionEvent = ctx.on('session/event', ((session: { id?: string }, event: unknown) => {
    const sessionId = String(session?.id ?? '')
    if (sessionId) bridge.onSessionEvent(sessionId, event)
  }) as never)
  // Prepend a narrowly scoped answerer so only approvals belonging to a live
  // Obsidian-origin HUD request leave the Harness web surface. All other
  // requests delegate to the host's normal approval UI.
  const offApproval = ctx.on('approval/request', (async (req: ApprovalRequest, next: () => Promise<ApprovalOutcome>) => {
    const sessionId = String(req.agent?.session?.id ?? '')
    const approvalId = unmatchedApprovalId(req.agent?.session?.events ?? [], req.callId)
    if (!sessionId || !approvalId) return next()
    const pending = bridge.beginApproval({
      id: approvalId,
      sessionId,
      toolName: req.toolName,
      ...(req.callId !== undefined ? { callId: String(req.callId) } : {}),
      ...(req.reason !== undefined ? { reason: req.reason } : {}),
      ...(req.signal !== undefined ? { signal: req.signal } : {}),
    })
    return pending ?? next()
  }) as never, { prepend: true })
  const offPreStep = ctx.on('agent/pre-step', (async (payload: { agent: { session?: { id?: string }; id?: string }; step: number }, next: () => Promise<unknown>) => {
    const decision = await next()
    const sessionId = payload.agent?.session?.id ?? payload.agent?.id ?? ''
    if (sessionId) consumeAtStep(bus, sessionId, payload.step)
    return decision
  }) as never)

  const offDisposed = ctx.on('agent/disposed', ({ agent }: { agent: { id: string; session?: { id?: string } } }) => {
    bus.clear(agent.id)
    bridge.markSessionDisposed(String(agent.session?.id ?? agent.id))
  })

  ctx.inject(['tools', 'settings', 'webServer', 'agents', 'approval', 'systemPrompt'], (scope) => {
    scope.systemPrompt.section({
      name: 'obsidian-context',
      order: 90,
      text: (sectionCtx: { agent?: { session?: { id?: string } } }) => renderContextForSession(bus, sectionCtx?.agent?.session?.id ?? ''),
    })
    const settings = scope.settings.register(SETTINGS_NAMESPACE as unknown as SettingsNamespace, Config) as unknown as SettingsScope<WorkbenchConfig>
    const approvalService = scope.approval as ApprovalService
    const service = new VaultService({
      config: settings,
      approval: approvalService,
      logger: scope.logger,
    })

    scope.effect(() => {
      registerObsidianTools(scope as never, service, bus)
      registerWebRoutes(scope as never, service, bus, bridge)

      return () => {
        offDisposed()
        offApproval()
        offPreStep()
        offSessionEvent()
        bridge.dispose()
        service.dispose()
      }
    })
  })
}
