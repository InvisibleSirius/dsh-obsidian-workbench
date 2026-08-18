/**
 * remark 插件：Obsidian Embed（`![[...]]`）→ 可审计 mdast 节点。
 * - 整段只有一个 embed 目标 → 块级替换为 `obw-embed` 自定义元素（笔记嵌入）或图片（image）。
 * - 行内出现 embed → 就地替换：图片目标/带宽度 → image 节点；笔记目标 → `obw-embed` 元素。
 * 图片 url 使用 `embed-image:` 转发 scheme，由组件走 Vault attachment 接口原位渲染。
 * 目标只做静态解析与逃逸形状校验；真实解析权在 Vault 侧路径安全接口。
 */
import { visit } from 'unist-util-visit'
import { parseLinkTarget, isPathEscapeAttempt } from './sanitize.js'
import type { Root, Paragraph, Image, Text, Node, PhrasingContent } from 'mdast'

const EMBED_RE = /!\[\[([^\[\]\n]+)\]\]/g
const IMAGE_EXT = /\.(png|jpe?g|gif|webp|avif|svg|bmp|ico)$/i

export function isImageEmbedTarget(target: string): boolean {
  return IMAGE_EXT.test((target ?? '').split('|')[0].trim().toLowerCase())
}

function makeImageNode(target: string, width: string | null): Image {
  const node: Image = { type: 'image', url: 'embed-image:' + target, alt: '' }
  const props: Record<string, unknown> = { 'data-embed-target': target, alt: '' }
  if (width) props.width = width + 'px'
  ;(node as any).data = { hProperties: props }
  return node
}

function makeEmbedNode(target: string, subpath: string): Node {
  const props: Record<string, unknown> = { 'data-embed-target': target }
  if (subpath) props['data-embed-subpath'] = subpath
  return { type: 'paragraph', data: { hName: 'obw-embed', hProperties: props }, children: [] } as unknown as Node
}

/** 用 embed 命中重写一个纯文本节点，返回新子树（引用同一 Para 局部替换）。 */
function rewriteTextToNodes(text: string, base: Paragraph): Array<Text | Image | Node> {
  const out: Array<Text | Image | Node> = []
  let cursor = 0
  for (const m of text.matchAll(EMBED_RE)) {
    const idx = m.index ?? 0
    if (idx > cursor) out.push({ type: 'text', value: text.slice(cursor, idx) })
    const body = m[1]
    const parts = body.split('|')
    let target = parts[0].trim()
    let width: string | null = null
    if (parts.length > 1 && /^\d+$/.test((parts[parts.length - 1] ?? '').trim())) {
      width = (parts[parts.length - 1] ?? '').trim()
      if (parts.length > 2) target = parts.slice(0, -1).join('|').trim()
      else target = parts[0].trim()
    }
    if (isPathEscapeAttempt(target)) {
      out.push({ type: 'text', value: '⚠ 非法嵌入目标' })
    } else if (isImageEmbedTarget(target)) {
      out.push(makeImageNode(target, width))
    } else {
      const t = parseLinkTarget(target)
      out.push(makeEmbedNode(t.path || target, t.subpath))
    }
    cursor = idx + m[0].length
  }
  if (cursor < text.length) out.push({ type: 'text', value: text.slice(cursor) })
  return out
}

export function remarkObsidianEmbed() {
  return (tree: Root) => {
    visit(tree, 'paragraph', (para: Paragraph) => {
      for (const child of [...para.children]) {
        if (child.type !== 'text') continue
        const textNode = child as Text
        if (!textNode.value || !textNode.value.includes('![[')) continue
        // 整段 = 单一 embed（允许首尾空白）
        const hits = [...textNode.value.matchAll(EMBED_RE)]
        const isOnlyContent =
          hits.length === 1 &&
          textNode.value.slice(0, hits[0].index).trim() === '' &&
          textNode.value.slice((hits[0].index ?? 0) + hits[0][0].length).trim() === ''
        if (isOnlyContent) {
          const h = hits[0]
          const body = h[1]
          const parts = body.split('|')
          let target = parts[0].trim()
          let width: string | null = null
          if (parts.length > 1 && /^\d+$/.test((parts[parts.length - 1] ?? '').trim())) {
            width = (parts[parts.length - 1] ?? '').trim()
            if (parts.length > 2) target = parts.slice(0, -1).join('|').trim()
            else target = parts[0].trim()
          }
          if (isPathEscapeAttempt(target)) {
            ;(para as any).data = { hName: 'obw-embed-error', hProperties: { 'data-embed-target': target } }
            para.children = []
          } else if (isImageEmbedTarget(target)) {
            para.children = [makeImageNode(target, width)]
          } else {
            ;(para as any).type = 'paragraph'
            ;(para as any).data = { hName: 'obw-embed', hProperties: breadth(target, width) }
            para.children = []
          }
          return
        }
        // 行内：局部替换整个文本节点
        const replacement = rewriteTextToNodes(textNode.value, para)
        para.children.splice(para.children.indexOf(textNode), 1, ...(replacement as PhrasingContent[]))
      }
    })
  }
}

function breadth(target: string, width: string | null): Record<string, unknown> {
  const t = parseLinkTarget(target)
  const props: Record<string, unknown> = { 'data-embed-target': t.path || target }
  if (t.subpath) props['data-embed-subpath'] = t.subpath
  if (width) props['data-embed-width'] = width
  return props
}

/** 递归 embed 深度上限（Gate 1B：note embed 必须检测循环引用 + 深度限制）。 */
export const EMBED_DEPTH_LIMIT = 4

/**
 * 纯函数：判定一次 embed 是否应被阻断。
 * @returns 'cycle' | 'depth' | null（null = 允许）
 */
export function shouldBlockEmbed(target: string, subpath: string | undefined, depth: number, visited: string[]): 'cycle' | 'depth' | null {
  if (depth >= EMBED_DEPTH_LIMIT) return 'depth'
  const key = (target || '') + '#' + (subpath || '')
  if (visited.includes(key)) return 'cycle'
  return null
}
