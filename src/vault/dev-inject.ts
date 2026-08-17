/**
 * 开发环境专用 Proposal 注入门控（Gate 2）。
 *
 * 目的：在不依赖真实模型供应商的前提下，独立验证 Proposal 前后端 + UI 链路
 * （Diff 显示 / 拒绝后磁盘不变 / 接受后写盘 / 撤销恢复 / expectedHash 不匹配拒绝接受），
 * 避免把模型供应商故障与插件故障混为一体。
 *
 * 门控规则（保守实现）：
 *  - 显式测试开关 DSH_OBSIDIAN_DEV_INJECT=1|true|yes → 启用（即使 NODE_ENV=production，
 *    仅限用户明确打开时）；
 *  - 否则仅当 NODE_ENV 被明确设置且不等于 production（如 development/test）时启用；
 *  - NODE_ENV 未设置（生产 DSH 运行常如此）→ 默认关闭。
 *
 * 注入只走 VaultService.createProposal（绝不写盘）；磁盘变化只可能发生在正常的
 * accept 流程，与模型生成的 Proposal 走完全相同的校验与原子写路径。
 * 该设施不进 tools 目录（不注册为任何 LLM 工具），仅提供条件注册的 HTTP 端点。
 */

export interface DevInjectEnv {
  NODE_ENV?: string
  DSH_OBSIDIAN_DEV_INJECT?: string
}

export function devInjectionEnabled(env: DevInjectEnv = process.env): boolean {
  const flag = env.DSH_OBSIDIAN_DEV_INJECT
  if (flag === '1' || flag === 'true' || flag === 'yes') return true
  const nodeEnv = env.NODE_ENV
  return typeof nodeEnv === 'string' && nodeEnv !== '' && nodeEnv !== 'production'
}
