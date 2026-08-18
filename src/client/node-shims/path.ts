/**
 * 浏览器端 node:path 安全垫片（remark/vfile 生态需要路径命名空间）。
 * 仅实现 renderer 用到的少量 API；与浏览器 URL 语义保持一致，不访问文件系统。
 */
export const sep = '/'
export const posix = pathShim
export const win32 = pathShim

export function basename(p, ext) {
  const base = String(p ?? '').split('/').pop() || ''
  return ext && base.endsWith(ext) ? base.slice(0, -ext.length) : base
}
export function dirname(p) {
  const s = String(p ?? '')
  if (!s) return '.'
  const parts = s.split('/')
  parts.pop()
  return parts.join('/') || (s.startsWith('/') ? '/' : '.')
}
export function extname(p) {
  const base = String(p ?? '').split('/').pop() || ''
  const dot = base.lastIndexOf('.')
  return dot > 0 ? base.slice(dot) : ''
}
export function join(...parts) {
  return parts.filter(Boolean).join('/').replace(/\/+/g, '/')
}
export function resolve(...parts) {
  return join(...parts)
}
export function normalize(p) { return String(p ?? '').replace(/\/+/g, '/') }

const pathShim = { sep: '/', basename, dirname, extname, join, resolve, normalize }
export default {
  sep: '/', posix: pathShim, win32: pathShim,
  basename, dirname, extname, join, resolve, normalize,
}
