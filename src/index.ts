/**
 * dsh-obsidian-workbench — host 插件入口。
 * Obsidian 研究工作台：Vault 授权/只读浏览/全文检索/引用/受控回写。
 * 装配：tools + settings + webServer + agents + approval 五类服务。
 */
import type { Context } from 'cordis'
import type { SettingsNamespace, SettingsScope } from '@deepseek-ai/dsh-settings'
import type { ApprovalService } from '@deepseek-ai/dsh-user-approval'
import { Config, SETTINGS_NAMESPACE } from './vault/config.js'
import type { WorkbenchConfig } from './vault/config.js'
import { VaultService } from './vault/service.js'
import { ContextBus } from './vault/context-bus.js'
import { registerObsidianTools } from './vault/tools.js'
import { registerWebRoutes } from './vault/web.js'

export const name = 'obsidian-workbench'

export function apply(ctx: Context): void {
  ctx.inject(['tools', 'settings', 'webServer', 'agents', 'approval'], (scope) => {
    const settings = scope.settings.register(SETTINGS_NAMESPACE as unknown as SettingsNamespace, Config) as unknown as SettingsScope<WorkbenchConfig>
    const bus = new ContextBus()
    const approvalService = scope.approval as ApprovalService
    const service = new VaultService({
      config: settings,
      approval: approvalService,
      logger: scope.logger,
    })

    scope.effect(() => {
      registerObsidianTools(scope as never, service, bus)
      registerWebRoutes(scope as never, service, bus)

      // 会话级上下文注入：下一条用户消息入队前把 UI 勾选的笔记片段注入该会话。
      const offInbox = scope.on('agent/inbox/inserted', ({ agent }: { agent: { id: string; inject(message: unknown): void } }) => {
        const entries = bus.take(agent.id)
        if (!entries.length) return
        const message = bus.buildMessage(entries)
        if (message) {
          try {
            agent.inject(message)
          } catch (error) {
            scope.logger?.warn?.('[obsidian-workbench] 上下文注入失败：' + String((error as Error)?.message ?? error))
          }
        }
      })

      return () => {
        offInbox()
        service.dispose()
      }
    })
  })
}
