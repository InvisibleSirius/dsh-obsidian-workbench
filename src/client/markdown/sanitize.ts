/**
 * Markdown 安全策略（纯函数，供渲染器与测试共用）。
 * - URL 协议白名单：http/https/mailto + 内部转发 scheme（wikilink:/embed-image:/tag:/attachment:）。
 * - 原始 HTML 默认禁用：react-markdown `skipHtml` 开启即可，不在本文处理。
 * - 本地附件/笔记嵌入一律经 scheme 转发，由 Reader/Eembed 组件走 Vault 路径安全接口，
 *   不允许任意 file: / javascript: 或路径逃逸。
 */

/** 允许的外部链接协议（其余一律置空/拦截）。 */
const EXTERNAL_PROTOCOLS = ['http:', 'https:', 'mailto:']

/** 内部转发 scheme（Renderer/组件内部使用，绝不直连文件系统）。 */
export const INTERNAL_SCHEMES = ['wikilink:', 'tag:', 'embed-image:', 'attachment:']

/** react-markdown urlTransform 用：外部链接必须命中白名单，内部 scheme 放行，其余返回空串。 */
export function safeUrlTransform(url: string): string {
  const value = String(url ?? '')
  if (!value) return ''
  const match = /^([a-z][a-z0-9+.-]*):/i.exec(value)
  if (!match) {
    // 无协议的相对/裸路径：放给组件判断 —— 渲染层 LinkComponent 只允许 http(s)/mailto 成为可点击外链，
    // 相对路径图片由 ImageComponent 走 Vault attachment 接口；相对路径链接不会生成可点击外链。
    return value
  }
  const scheme = (match[1] + ':').toLowerCase()
  // 内部转发 scheme（wikilink/embed/tag/attachment）→ 原样放行由组件接管
  if (INTERNAL_SCHEMES.includes(scheme)) return value
  if (EXTERNAL_PROTOCOLS.includes(scheme)) return value
  if (scheme === 'data:') {
    // 允许 data:image 内联（Vault 图片由 attachment 接口返回 blob url，避免直连路径逃逸）
    if (/^data:image\//i.test(value)) return value
    return ''
  }
  return ''
}

/** 判定一个目标字符串是否看起来像危险链接（测试用）。 */
export function isDangerousUrl(url: string): boolean {
  return /javascript:|vbscript:|data:text\/html|file:\/\//i.test(String(url ?? ''))
}

/**
 * 解析 wikilink/embed 目标：`目标#子路径`（heading 或 ^block）与 `|显示名`。
 * 返回结构化信息；不在此处访问文件系统。
 */
export function parseLinkTarget(raw: string): {
  path: string
  subpath: string
  isBlock: boolean
  display: string
} {
  const value = String(raw ?? '').trim()
  // 分离别名：[[path|alias]]
  let body = value
  let display = ''
  const pipe = value.indexOf('|')
  if (pipe >= 0) {
    body = value.slice(0, pipe).trim()
    display = value.slice(pipe + 1).trim()
  }
  // 分离子路径：#heading 或 #^block
  let path = body
  let subpath = ''
  let isBlock = false
  const hash = body.indexOf('#')
  if (hash >= 0) {
    path = body.slice(0, hash).trim()
    subpath = body.slice(hash + 1).trim()
    isBlock = subpath.startsWith('^')
    subpath = subpath.replace(/^\^/, '')
  }
  return { path, subpath, isBlock, display: display || subpath || path }
}

/**
 * 检查 embed/图片目标是否可能逃逸 Vault 根。
 * 只做静态形状校验：绝对路径、`..` 上跳、URL scheme 均为非法；真正的解析权在 Vault 侧。
 */
export function isPathEscapeAttempt(target: string): boolean {
  const value = String(target ?? '')
  if (!value) return false
  if (/^\/|^[a-zA-Z]:[\\/]/.test(value)) return true // 绝对路径/盘符
  if (/^(\.\.\/|\.\.\\)/.test(value)) return true // 上跳
  if (/^[a-z][a-z0-9+.-]*:/i.test(value)) return true // 任何 scheme
  if (value.includes('\0')) return true
  return false
}

/** 判断路径是否为 markdown 文件（用于 note embed 判定）。 */
export function isMarkdownPath(target: string): boolean {
  return /\.md$/i.test(String(target ?? ''))
}
