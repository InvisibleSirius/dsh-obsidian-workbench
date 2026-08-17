/**
 * 插件设置：Vault 授权清单、写开关、预算与排除规则。
 * 通过 ctx.settings 注册，持久化于 ~/.dsh/settings.yaml，重启保留。
 */
import z from '@deepseek-ai/schemastery'

export interface VaultEntry {
  /** 稳定 id = canonical path 的 sha256 前 16 位。 */
  id: string
  /** 用户可见名称（默认取目录名，可改）。 */
  name: string
  /** 用户输入的原始路径（用于展示与重连）。 */
  path: string
  /** canonical 绝对路径（realpath）。 */
  root: string
  /** 用户已明确确认授权。 */
  confirmed: boolean
  /** 该 Vault 是否允许写入（全局 writeMode 之下）。 */
  allowWrite: boolean
  addedAt: number
}

export type WriteMode = 'off' | 'ask'

export interface WorkbenchConfig {
  vaults: VaultEntry[]
  activeVaultId: string
  writeMode: WriteMode
  maxFileBytes: number
  maxContextChars: number
  excludeDirs: string[]
  excludePatterns: string[]
  backupEnabled: boolean
  watchEnabled: boolean
  maxSearchResults: number
}

export const Config: z<WorkbenchConfig> = z.object({
  vaults: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      path: z.string(),
      root: z.string(),
      confirmed: z.boolean(),
      allowWrite: z.boolean(),
      addedAt: z.number(),
    }),
  ).default([]),
  activeVaultId: z.string().default(''),
  writeMode: z.union([z.const('off'), z.const('ask')]).default('off'),
  maxFileBytes: z.number().min(1024).default(1024 * 1024),
  maxContextChars: z.number().min(1000).default(24000),
  excludeDirs: z.array(z.string()).default([]),
  excludePatterns: z.array(z.string()).default([]),
  backupEnabled: z.boolean().default(true),
  watchEnabled: z.boolean().default(true),
  maxSearchResults: z.number().min(1).max(200).default(50),
})

export type ConfigScope = {
  get(): WorkbenchConfig
  update(patch: Partial<WorkbenchConfig>): Promise<void>
}

export const SETTINGS_NAMESPACE = 'obsidian-workbench'
