/**
 * remark 插件：Obsidian Callout（`> [!TYPE] 标题`）→ 可审计 mdast 节点。
 * 实现：把识别出的 blockquote 转换为携带 `data.hName/hProperties` 的节点，
 * mdast-util-to-hast 会用 `hName` 生成自定义元素 `obw-callout`，
 * react-markdown 通过 components[tagName] 映射到 <Callout> 组件。
 * 支持类型：NOTE/WARNING/TIP/INFO/DANGER + 自定义；支持标题行内格式。
 */
import { visit } from 'unist-util-visit'
import type { Root, Blockquote, Paragraph, Text, RootContent } from 'mdast'

const CALLOUT_RE = /^\[!([A-Za-z][\w-]*)\]/i
const KNOWN: Record<string, string> = {
  NOTE: 'note',
  WARNING: 'warning',
  TIP: 'tip',
  INFO: 'info',
  DANGER: 'danger',
  IMPORTANT: 'important',
  SUCCESS: 'success',
  QUESTION: 'question',
  FAIL: 'fail',
  ERROR: 'error',
  CAUTION: 'caution',
  EXAMPLE: 'example',
  QUOTE: 'quote',
  ABSTRACT: 'abstract',
  BUG: 'bug',
  CHECK: 'check',
  TODO: 'todo',
}

/** 把 blockquote 就地改写为 callout 节点（同样结构，仅附加 hName/hProperties）。 */
function toCallout(quote: Blockquote, type: string, title: string | null): Blockquote {
  const className = ['obw-callout', 'obw-callout-' + type]
  const props: Record<string, unknown> = { className, 'data-callout-type': type }
  if (title) props['data-callout-title'] = title
  ;(quote as any).data = { ...((quote as any).data ?? {}), hName: 'obw-callout', hProperties: props }
  return quote
}

export function remarkObsidianCallout() {
  return (tree: Root) => {
    visit(tree, 'blockquote', (quote: Blockquote) => {
      const first = quote.children[0]
      if (!first || first.type !== 'paragraph') return
      const firstText = (first.children.find((c) => c.type === 'text') as Text | undefined)?.value ?? ''
      const m = CALLOUT_RE.exec(firstText.trimStart())
      if (!m) return
      const rawType = m[1].toUpperCase()
      const type = KNOWN[rawType] ?? rawType.toLowerCase()
      // 标题 = 去掉 `[!TYPE]` 后剩余的行首文本（单行时为整行剩余；多行取第一段）
      let title: string | null = null
      const head = firstText.trimStart().slice(m[0].length)
      const headClean = head.replace(/^\s+/, '')
      if (headClean) {
        // 调用 mdast text 节点为原始文本，这里直接取 headClean（可能含行内格式，交由渲染层处理）
        title = headClean
      }
      toCallout(quote, type, title)
    })
  }
}

/** 供测试导出的纯函数：识别并规范化 callout 类型。 */
export function normalizeCalloutType(raw: string): string {
  const m = CALLOUT_RE.exec(String(raw ?? '').trimStart())
  if (!m) return ''
  const t = m[1].toUpperCase()
  return KNOWN[t] ?? t.toLowerCase()
}
