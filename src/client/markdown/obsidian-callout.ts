/**
 * remark 插件：Obsidian Callout（`> [!TYPE] 标题`）→ 可审计 mdast 节点。
 * 实现：把识别出的 blockquote 转换为携带 `data.hName/hProperties` 的节点，
 * mdast-util-to-hast 会用 `hName` 生成自定义元素 `obw-callout`，
 * react-markdown 通过 components[tagName] 映射到 <Callout> 组件。
 *
 * alpha.3 重构（修复标题重复渲染 + 黑色背景/黑色文字）：
 * - 把 `[!TYPE]` 标记从首段文本中剥离；首行剩余行内内容作为"标题头"段落，
 *   打上 data-callout-head 标记由 <Callout> 渲染进头部（保留加粗/链接等行内格式）；
 * - 标题行之后的换行内容（`> [!INFO] 标题\n> 内容` 合并为同一段）拆回正文，
 *   不再把标题行重复渲染进 content；
 * - 无标题（`> [!TIP]` 后直接换行）时首行整段移除，正文从下一行开始；
 * - 支持类型：NOTE/WARNING/TIP/INFO/DANGER/SUCCESS + 自定义。
 */
import { visit } from 'unist-util-visit'
import type { Root, Blockquote, Paragraph, Text } from 'mdast'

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

type InlineNode = { type: string; value?: string; children?: unknown[] }

/** 提取行内节点纯文本（标题字符串 / 测试断言用）。 */
function inlineText(children: InlineNode[]): string {
  let out = ''
  for (const c of children) {
    if (c.type === 'text') out += c.value ?? ''
    else if (c.type === 'link' || c.type === 'strong' || c.type === 'emphasis' || c.type === 'inlineCode' || c.type === 'delete') {
      out += inlineText((c.children as InlineNode[]) ?? [])
    }
  }
  return out.trim()
}

/** 把 blockquote 就地改写为 callout 节点（同样结构，仅附加 hName/hProperties）。 */
function toCallout(quote: Blockquote, type: string, title: string | null): Blockquote {
  const className = ['obw-callout', 'obw-callout-' + type]
  const props: Record<string, unknown> = {
    className,
    'data-callout-type': type,
    'data-callout-has-title': title ? '1' : '0',
  }
  if (title) props['data-callout-title'] = title
  ;(quote as any).data = { ...((quote as any).data ?? {}), hName: 'obw-callout', hProperties: props }
  return quote
}

/**
 * 剥离首段的 `[!TYPE]` 标记，并按首行换行把"标题行"与"正文起始行"拆开。
 * 返回 { titleNodes, bodyNodes }：titleNodes 为标题行的行内节点（渲染进 head）；
 * bodyNodes 为换行后的正文起始行节点（作为新段落插回 body）。
 */
function splitTitleAndBody(first: Paragraph, markerLen: number): { titleNodes: InlineNode[]; bodyNodes: InlineNode[] } {
  const titleNodes: InlineNode[] = []
  const bodyNodes: InlineNode[] = []
  let inBody = false
  let markerHandled = false
  for (const child of first.children) {
    if (child.type !== 'text') {
      ;(inBody ? bodyNodes : titleNodes).push(child as InlineNode)
      continue
    }
    let value = child.value ?? ''
    if (!markerHandled) {
      value = value.slice(markerLen)
      markerHandled = true
    }
    if (inBody) {
      if (value) bodyNodes.push({ ...child, value })
      continue
    }
    const nl = value.indexOf('\n')
    if (nl < 0) {
      if (value.trim()) titleNodes.push({ ...child, value })
      continue
    }
    const before = value.slice(0, nl)
    const after = value.slice(nl + 1)
    if (before.trim()) titleNodes.push({ ...child, value: before.replace(/^\s+/, '') })
    if (after) bodyNodes.push({ ...child, value: after })
    inBody = true
  }
  return { titleNodes, bodyNodes }
}

export function remarkObsidianCallout() {
  return (tree: Root) => {
    visit(tree, 'blockquote', (quote: Blockquote) => {
      const first = quote.children[0]
      if (!first || first.type !== 'paragraph') return
      const firstText = first.children.find((c): c is Text => c.type === 'text')
      if (!firstText) return
      const raw = firstText.value
      const lead = raw.length - raw.trimStart().length
      const m = CALLOUT_RE.exec(raw.slice(lead))
      if (!m) return
      const rawType = m[1].toUpperCase()
      const type = KNOWN[rawType] ?? rawType.toLowerCase()
      const { titleNodes, bodyNodes } = splitTitleAndBody(first, lead + m[0].length)
      const title = inlineText(titleNodes)
      toCallout(quote, type, title || null)

      const rebuilt: typeof quote.children = []
      if (titleNodes.length > 0) {
        const headParagraph: Paragraph = {
          type: 'paragraph',
          children: titleNodes as never,
        }
        ;(headParagraph as any).data = { hProperties: { 'data-callout-head': '1' } }
        rebuilt.push(headParagraph)
      }
      if (bodyNodes.length > 0) {
        rebuilt.push({ type: 'paragraph', children: bodyNodes as never })
      }
      rebuilt.push(...quote.children.slice(1))
      quote.children = rebuilt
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
