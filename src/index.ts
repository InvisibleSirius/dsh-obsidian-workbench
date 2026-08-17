/**
 * dsh-obsidian-workbench — host 插件入口。
 * Obsidian 研究工作台：Vault 授权/只读浏览/全文检索/引用/受控回写。
 * 装配：tools + settings + webServer + agents + approval 五类服务。
 */
import type { Context } from '@deepseek-ai/cordis'
import type { SettingsNamespace, SettingsScope } from '@deepseek-ai/dsh-settings'
import type { ApprovalService } from '@deepseek-ai/dsh-user-approval'
import { Config, SETTINGS_NAMESPACE } from './vault/config.js'
import type { WorkbenchConfig } from './vault/config.js'
import { VaultService } from './vault/service.js'
import { ContextBus, renderContextForSession, consumeAtStep } from './vault/context-bus.js'
import { registerObsidianTools } from './vault/tools.js'
import { registerWebRoutes } from './vault/web.js'

export const name = 'obsidian-workbench'

export function apply(ctx: Context): void {
  // 会话级上下文注入：systemPrompt section 渲染待注入笔记（模型必然可见），
  // agent/pre-step 第 1 步消费队列（副作用通道可靠，返回值通道经实测不可靠）。
  const bus = new ContextBus()
  const offPreStep = ctx.on('agent/pre-step', (async (payload: { agent: { session?: { id?: string }; id?: string }; step: number }, next: () => Promise<unknown>) => {
    const decision = await next()
    const sessionId = payload.agent?.session?.id ?? payload.agent?.id ?? ''
    if (sessionId) consumeAtStep(bus, sessionId, payload.step)
    return decision
  }) as never)

  const offDisposed = ctx.on('agent/disposed', ({ agent }: { agent: { id: string } }) => {
    bus.clear(agent.id)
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
      registerWebRoutes(scope as never, service, bus)

      return () => {
        offDisposed()
        offPreStep()
        service.dispose()
      }
    })
  })
}
