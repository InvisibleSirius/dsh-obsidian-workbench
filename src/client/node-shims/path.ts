/**
 * 浏览器端 node:path 安全垫片（remark/vfile 生态需要路径命名空间）。
 * 仅实现 renderer 用到的少量 API；与浏览器 URL 语义保持一致，不访问文件系统。
 */
export const sep = '/'

export function basename(p: string, ext?: string): string {
  const base = String(p ?? '').split('/').pop() || ''
  return ext && base.endsWith(ext) ? base.slice(0, -ext.length) : base
}
export function dirname(p: string): string {
  const s = String(p ?? '')
  if (!s) return '.'
  const parts = s.split('/')
  parts.pop()
  return parts.join('/') || (s.startsWith('/') ? '/' : '.')
}
export function extname(p: string): string {
  const base = String(p ?? '').split('/').pop() || ''
  const dot = base.lastIndexOf('.')
  return dot > 0 ? base.slice(dot) : ''
}
export function join(...parts: string[]): string {
  return parts.filter(Boolean).join('/').replace(/\/+/g, '/')
}
export function resolve(...parts: string[]): string {
  return join(...parts)
}
export function normalize(p: string): string { return String(p ?? '').replace(/\/+/g, '/') }

export const posix = {
  sep: '/', basename, dirname, extname, join, resolve, normalize,
}
export const win32 = posix

export default {
  sep: '/', posix, win32,
  basename, dirname, extname, join, resolve, normalize,
}
