/**
 * remark 插件：Obsidian wikilink / 标签 → 可审计 mdast 节点。
 * - `[[目标]]` / `[[目标|别名]]` / `[[目标#标题]]` / `[[目标#^块]]` / `[[#当前笔记标题]]`
 *   → mdast link，url 使用内部转发 scheme `wikilink:`，由组件按 scheme 接管（点击打开笔记/定位）。
 * - `#标签` 与 `嵌套/标签` → link，url 使用 `tag:` 转发，由组件渲染为 chip。
 *
 * 只在单文本节点内做有上下文的片段切分（不动全文），命中片段替换为 link，交错原文保留为 text。
 * 不访问文件系统；不产生原始 HTML。
 */
import { visit } from 'unist-util-visit'
import { parseLinkTarget } from './sanitize.js'
import type { Root, Text, Link, Parents } from 'mdast'

const WIKILINK_RE = /\[\[([^\[\]\n]+)\]\]/g
// 标签：行首/空白/中文标点后的 `#标签`。标签字符排除分隔符（空白、#、中英文标点、
// 括号、引号、反斜杠、竖线、尖括号）。嵌套标签用 `/` 连接。
// 捕获组 1 = 边界（可为空串），组 2 = 标签本体。
const TAG_RE = /(^|[\s，。、(（:：;；!！?？])#([^,#\s()\[\]{}"'<>\\|\u3000，。、:：;；!！?？]+)/g

interface Hit {
  start: number
  end: number
  url: string
  label: string
}

/** 单文本节点的一次性切分重写。返回是否发生重写。 */
export function rewriteTextNode(node: Text): Text[] {
  const value = node.value
  if (!value) return [node]
  const hasWiki = value.includes('[[')
  const hasTag = /(^|[\s，。、(（:：;；!！?？])#/u.test(value)
  if (!hasWiki && !hasTag) return [node]

  const hits: Hit[] = []
  if (hasWiki) {
    for (const m of value.matchAll(WIKILINK_RE)) {
      const start = m.index ?? 0
      // 跳过 embed `![[...]]` 内的 [[...]]（由 embed 插件处理）
      if (start > 0 && value[start - 1] === '!') continue
      const t = parseLinkTarget(m[1])
      const isSelf = t.path === ''
      const pathPart = isSelf ? '#' : t.path + '#'
      const subpathPart = t.subpath ? t.subpath : ''
      const url = 'wikilink:' + pathPart + subpathPart
      hits.push({
        start,
        end: start + m[0].length,
        url,
        label: t.display || t.subpath || t.path || '当前笔记',
      })
    }
  }
  if (hasTag) {
    for (const m of value.matchAll(TAG_RE)) {
      const boundary = m[1] ?? ''
      const tag = m[2]
      const start = (m.index ?? 0) + boundary.length
      const end = start + tag.length
      hits.push({ start, end, url: 'tag:' + tag, label: tag })
    }
  }
  if (hits.length === 0) return [node]

  hits.sort((a, b) => a.start - b.start)
  // 合并重叠（wikilink 优先保留，重叠标签丢弃）
  const merged: Hit[] = []
  for (const h of hits) {
    const prev = merged[merged.length - 1]
    if (prev && h.start < prev.end) continue
    merged.push(h)
  }

  const out: Text[] = []
  let cursor = 0
  for (let i = 0; i < merged.length; i += 1) {
    const h = merged[i]
    if (h.start > cursor) out.push({ type: 'text', value: value.slice(cursor, h.start) })
    const link: Link = { type: 'link', url: h.url, children: [{ type: 'text', value: h.label }] }
    out.push(link as unknown as Text)
    cursor = h.end
  }
  if (cursor < value.length) out.push({ type: 'text', value: value.slice(cursor) })
  return out
}

export function remarkObsidianWikilink() {
  return (tree: Root) => {
    visit(tree, 'text', (node: Text, index: number | undefined, parent: Parents | undefined) => {
      if (!parent || index == null) return
      const replaced = rewriteTextNode(node)
      if (replaced.length === 1 && replaced[0] === node) return
      parent.children.splice(index, 1, ...replaced)
    })
  }
}
