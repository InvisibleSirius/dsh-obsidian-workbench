/**
 * 安全 Markdown → 元素树渲染器（零依赖，纯函数）。
 * 输出是结构化元素树（绝非 HTML 字符串）：所有文本只进入 text 节点，
 * 由消费方（React createElement）天然转义——恶意 HTML/脚本不可能注入 DOM。
 * 供 client 阅读器使用；node 测试直接断言树结构与转义行为。
 */

export type MdNode =
  | { t: 'text'; v: string }
  | { t: 'el'; tag: string; attrs: Record<string, string>; children: MdNode[] }

export function text(v: string): MdNode {
  return { t: 'text', v }
}

export function el(tag: string, attrs: Record<string, string> = {}, children: MdNode[] = []): MdNode {
  return { t: 'el', tag, attrs, children }
}

export interface MdRenderOptions {
  showFrontmatter?: boolean
}

const BACKTICK = String.fromCharCode(96)

/** 行内格式：**加粗**、*斜体*、~~删除~~、代码、#标签、[[wikilink]]、[text](url)、![alt](src)。 */
export function renderInline(raw: string, opts: MdRenderOptions): MdNode[] {
  const out: MdNode[] = []
  const src = String(raw ?? '')
  const inlineRe = new RegExp(
    '(\\*\\*[^*\\n]+\\*\\*|\\*[^*\\n]+\\*|~~[^~\\n]+~~|' +
    BACKTICK + '[^' + BACKTICK + '\\n]+' + BACKTICK +
    '|\\[\\[[^\\[\\]\\n]+\\]\\]' +
    '|!\\[[^\\[\\]\\n]*\\]\\([^()\\n\\s]+\\)' +
    '|\\[[^\\[\\]\\n]*\\]\\([^()\\n\\s]+\\)' +
    '|#[^\\s#(),，.。:：;；!！?？\\[\\]{}]+)',
    'g',
  )
  let last = 0
  for (const match of src.matchAll(inlineRe)) {
    const index = match.index ?? 0
    if (index > last) out.push(text(src.slice(last, index)))
    const token = match[0]
    if (token.startsWith('**')) out.push(el('strong', {}, [text(token.slice(2, -2))]))
    else if (token.startsWith('~~')) out.push(el('del', {}, [text(token.slice(2, -2))]))
    else if (token.startsWith('*')) out.push(el('em', {}, [text(token.slice(1, -1))]))
    else if (token.startsWith(BACKTICK)) out.push(el('code', {}, [text(token.slice(1, -1))]))
    else if (token.startsWith('[[')) {
      const body = token.slice(2, -2)
      const pipe = body.indexOf('|')
      const target = (pipe >= 0 ? body.slice(0, pipe) : body).trim()
      const label = (pipe >= 0 ? body.slice(pipe + 1) : body).trim() || target
      out.push(el('a', { 'data-wikilink': target }, [text(label)]))
    } else if (token.startsWith('![')) {
      const m = token.match(/!\[([^\[\]\n]*)\]\(([^()\n\s]+)\)/)
      if (m) out.push(el('img', { 'data-src': m[2], alt: m[1] }))
    } else if (token.startsWith('[')) {
      const m = token.match(/\[([^\[\]\n]*)\]\(([^()\n\s]+)\)/)
      if (m) out.push(el('a', { 'data-href': m[2] }, [text(m[1] || m[2])]))
    } else if (token.startsWith('#')) {
      out.push(el('span', { 'data-tag': token.slice(1) }, [text(token)]))
    } else {
      out.push(text(token))
    }
    last = index + token.length
  }
  if (last < src.length) out.push(text(src.slice(last)))
  return out
}

function isTableRow(line: string): boolean {
  return line.trimStart().startsWith('|') && line.trimEnd().endsWith('|')
}

function isSeparatorRow(line: string): boolean {
  return /^\s*\|?[\s:|-]+\|?\s*$/.test(line) && line.includes('-')
}

function splitTableRow(line: string): string[] {
  const body = line.trim()
  return body.slice(1, -1).split('|').map((c) => c.trim())
}

/** 行级 Markdown → 元素树。 */
export function renderMarkdownLines(lines: string[], opts: MdRenderOptions = {}): MdNode[] {
  const out: MdNode[] = []
  const src = Array.isArray(lines) ? lines : []
  let i = 0
  // frontmatter
  if (src[0] && src[0].trim() === '---') {
    const fmLines: string[] = []
    let j = 1
    for (; j < src.length; j += 1) {
      if (src[j].trim() === '---' || src[j].trim() === '...') break
      fmLines.push(src[j])
    }
    if (j < src.length) {
      i = j + 1
      if (opts.showFrontmatter !== false) {
        const rows = fmLines.map((line) => {
          const m = line.match(/^([A-Za-z][\w-]*)\s*:\s*(.*)$/)
          if (!m) return el('div', { class: 'obw-fm-row' }, [text(line)])
          return el('div', { class: 'obw-fm-row' }, [el('span', { class: 'obw-fm-key' }, [text(m[1])]), el('span', { class: 'obw-fm-val' }, [text(m[2])])])
        })
        out.push(el('div', { class: 'obw-frontmatter' }, [el('div', { class: 'obw-fm-title' }, [text('frontmatter')]), ...rows]))
      }
    }
  }
  let listType: 'ul' | 'ol' | null = null
  let listCount = 0
  const flushList = (): void => {
    if (!listType) return
    const children = out.splice(out.length - listCount, listCount)
    out.push(el(listType, {}, children))
    listType = null
    listCount = 0
  }
  for (; i < src.length; i += 1) {
    const line = src[i]
    const trimmed = line.trim()

    if (trimmed === '') {
      flushList()
      continue
    }
    // 代码围栏
    const fence = line.match(new RegExp('^' + BACKTICK + '{3,}(.*)$'))
    if (fence) {
      flushList()
      const lang = fence[1].trim()
      const codeLines: string[] = []
      i += 1
      for (; i < src.length; i += 1) {
        if (new RegExp('^' + BACKTICK + '{3,}').test(src[i])) break
        codeLines.push(src[i])
      }
      out.push(el('pre', {}, [el('code', lang ? { class: 'language-' + lang } : {}, [text(codeLines.join('\n'))])]))
      continue
    }
    // heading
    const heading = line.match(/^(#{1,6})\s+(.*)$/)
    if (heading) {
      flushList()
      const level = heading[1].length
      const label = heading[2].trim()
      out.push(el('h' + Math.min(level, 6), { class: 'obw-heading', 'data-level': String(level) }, [text(label)]))
      continue
    }
    // hr
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      flushList()
      out.push(el('hr', {}))
      continue
    }
    // 表格
    if (isTableRow(trimmed) && i + 1 < src.length && isSeparatorRow(src[i + 1])) {
      flushList()
      const headers = splitTableRow(trimmed)
      const rows: string[][] = []
      i += 2
      for (; i < src.length && isTableRow(src[i].trim()); i += 1) {
        rows.push(splitTableRow(src[i].trim()))
      }
      i -= 1
      out.push(el('table', {}, [
        el('thead', {}, [el('tr', {}, headers.map((h) => el('th', {}, renderInline(h, opts))))]),
        el('tbody', {}, rows.map((row) => el('tr', {}, row.map((cell) => el('td', {}, renderInline(cell, opts)))))),
      ]))
      continue
    }
    // blockquote
    if (/^>/.test(trimmed)) {
      flushList()
      out.push(el('blockquote', {}, renderInline(trimmed.replace(/^>\s?/, ''), opts)))
      continue
    }
    // 列表
    const ulItem = trimmed.match(/^[-*+]\s+(.*)$/)
    const olItem = trimmed.match(/^\d+[.)]\s+(.*)$/)
    if (ulItem || olItem) {
      const nextType: 'ul' | 'ol' = ulItem ? 'ul' : 'ol'
      if (listType && listType !== nextType) flushList()
      if (!listType) {
        listType = nextType
        listCount = 0
      }
      const item = ulItem ?? olItem
      out.push(el('li', {}, renderInline(item ? item[1] : '', opts)))
      listCount += 1
      continue
    }
    flushList()
    // 段落
    out.push(el('p', {}, renderInline(line, opts)))
  }
  flushList()
  return out
}

/** 元素树 → 纯文本（测试与预算估算用）。 */
export function mdTreeToText(nodes: MdNode[]): string {
  let acc = ''
  const walk = (list: MdNode[]): void => {
    for (const node of list) {
      if (node.t === 'text') acc += node.v
      else walk(node.children)
    }
  }
  walk(nodes)
  return acc
}

/** 序列化为 JSON 字符串（测试断言用；不含 React）。 */
export function serializeTree(nodes: MdNode[]): string {
  return JSON.stringify(nodes)
}
