/**
 * 浏览器端 node:url 安全垫片（remark/vfile 生态）。
 * 仅提供 URL 的 fileURLToPath/pathToFileURL 浏览器近似（不访问文件系统）。
 */
export function fileURLToPath(u: string) {
  const s = String(u ?? '')
  const m = /^file:\/\/([^\/].*)$/.exec(s)
  return m ? decodeURIComponent(m[1]) : s.replace(/^file:\/\//, '')
}
export function pathToFileURL(p: string) {
  return new URL('file://' + String(p ?? ''))
}
export default { fileURLToPath, pathToFileURL, URL }
