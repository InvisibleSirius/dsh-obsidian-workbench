/**
 * 浏览器端 node:process 安全垫片（仅用于打包 remark/vfile 生态）。
 * 不提供真实 process 能力；只满足模块加载所需的默认导出。
 */
export const env = {}
export const platform = 'browser'
export function cwd() { return '/' }
export const pid = 0
export function nextTick(fn: () => void): void { void Promise.resolve().then(() => fn()) }
export default { env, platform, cwd, pid, nextTick }
