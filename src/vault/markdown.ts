/**
 * Markdown 结构解析（行级、零依赖）：frontmatter、heading、tag、wikilink、markdown 链接、代码围栏。
 * 只提取结构信息，不做渲染；原始行保留供切片与行号定位。
 */

export interface HeadingEntry {
  level: number
  text: string
  anchor: string
  line: number // 1-based
}

export interface LinkEntry {
  target: string // wikilink 目标或链接 URL
  display: string
  heading?: string // [[target#heading]]
  line: number
  kind: 'wikilink' | 'mdlink'
}

export interface CodeFence {
  lang: string
  startLine: number
  endLine: number // inclusive, 1-based
}

export interface ParsedNote {
  lines: string[]
  hasFrontmatter: boolean
  frontmatter: Record<string, string[]> // 同一 key 多值保留
  frontmatterLines: string[] // 原始 frontmatter 行（含 ---）
  headings: HeadingEntry[]
  tags: string[] // 去重、保持出现顺序；含 frontmatter tags 与正文 #tag
  links: LinkEntry[]
  codeFences: CodeFence[]
}

export function slugifyHeading(text: string): string {
  // 近似 Obsidian anchor：小写、空白与标点 → -、连续 - 合并
  return text
    .replace(/[*_~\u0060]/g, '')
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

export function parseMarkdown(raw: string): ParsedNote {
  const lines = String(raw ?? '').split(/\r?\n/)
  const headings: HeadingEntry[] = []
  const links: LinkEntry[] = []
  const tags: string[] = []
  const seenTags = new Set<string>()
  const codeFences: CodeFence[] = []
  const frontmatter: Record<string, string[]> = {}
  const frontmatterLines: string[] = []
  let hasFrontmatter = false
  let inFence = false
  let fenceLang = ''
  let fenceStart = 0
  let fmLine = 0 // 当前 frontmatter key 行（0 = 不在）

  const addTag = (tag: string): void => {
    const clean = tag.replace(/^#/, '').trim()
    if (!clean || clean.length > 128) return
    const lower = clean.toLowerCase()
    if (!seenTags.has(lower)) {
      seenTags.add(lower)
      tags.push(clean)
    }
  }

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    const lineNo = i + 1

    // frontmatter 块（文件开头）
    if (i === 0 && line.trim() === '---') {
      hasFrontmatter = true
      frontmatterLines.push(line)
      fmLine = 1
      continue
    }
    if (hasFrontmatter && fmLine > 0) {
      frontmatterLines.push(line)
      if (line.trim() === '---' || line.trim() === '...') {
        fmLine = 0
        continue
      }
      const match = line.match(/^([A-Za-z][\w-]*)\s*:\s*(.*)$/)
      if (match) {
        const key = match[1]
        let value = match[2].trim()
        if (key === 'tags' || key === 'tag') {
          // tags: [a, b] 或 tags: a, b 或 tags:\n - a 形式
          value = value.replace(/^\[|\]$/g, '')
          for (const tag of value.split(',')) addTag(tag.replace(/^['"]|['"]$/g, ''))
        }
        ;(frontmatter[key] || (frontmatter[key] = [])).push(value)
      }
      continue
    }

    // 代码围栏
    const fenceMatch = line.match(/^\u0060{3,}(.*)$/)
    if (fenceMatch) {
      if (!inFence) {
        inFence = true
        fenceLang = fenceMatch[1].trim()
        fenceStart = lineNo
      } else {
        inFence = false
        codeFences.push({ lang: fenceLang, startLine: fenceStart, endLine: lineNo })
      }
      continue
    }
    if (inFence) continue

    // heading（# 后必须跟空格；≤6 级）
    const headingMatch = line.match(/^(#{1,6})\s+(.*)$/)
    if (headingMatch) {
      const text = headingMatch[2].trim()
      headings.push({ level: headingMatch[1].length, text, anchor: slugifyHeading(text), line: lineNo })
      continue
    }

    // wikilink [[target|display]] / [[target#heading|display]]
    for (const match of line.matchAll(/\[\[([^\[\]\n]+)\]\]/g)) {
      const body = match[1].trim()
      if (!body) continue
      let target = body
      let display = ''
      let heading: string | undefined
      const pipe = body.indexOf('|')
      if (pipe >= 0) {
        target = body.slice(0, pipe).trim()
        display = body.slice(pipe + 1).trim()
      }
      const hash = target.indexOf('#')
      if (hash >= 0) {
        heading = target.slice(hash + 1).trim() || undefined
        target = target.slice(0, hash).trim()
      }
      if (!target) continue
      links.push({ target, display, heading, line: lineNo, kind: 'wikilink' })
    }

    // markdown 链接 [text](url) / [text](url "title")；跳过图片 ![]()
    for (const match of line.matchAll(/(?<!!)\[([^\[\]\n]*)\]\(([^()\s]+)(?:\s+["'][^"']*["'])?\)/g)) {
      const url = match[2].trim()
      if (!url) continue
      if (/^(https?|mailto|file|obsidian|data):/i.test(url)) continue // 外部协议不入反链
      let target = url
      let heading: string | undefined
      const hash = target.indexOf('#')
      if (hash >= 0) {
        heading = target.slice(hash + 1).trim() || undefined
        target = target.slice(0, hash).trim()
      }
      links.push({ target, display: match[1].trim() || target, heading, line: lineNo, kind: 'mdlink' })
    }

    // 行内 tag：#标签（不在代码内；允许 CJK 标签）
    for (const match of line.matchAll(/(?:^|[\s(（,，])(#[^\s#(),，.。:：;；!！?？'"“”\[\]{}]+)/g)) {
      addTag(match[1].slice(1))
    }
  }

  return { lines, hasFrontmatter, frontmatter, frontmatterLines, headings, tags, links, codeFences }
}

/** 定位 heading：返回该 heading 的起始行；不存在返回 null。 */
export function findHeadingLine(parsed: ParsedNote, headingText: string): number | null {
  const target = String(headingText || '').trim().toLowerCase()
  if (!target) return null
  for (const h of parsed.headings) {
    if (h.text.toLowerCase() === target || h.anchor === target || h.anchor === slugifyHeading(target)) return h.line
  }
  return null
}

/** 取 heading 区块：[headingLine, 下一个同级或更高级 heading 之前)。 */
export function headingSection(parsed: ParsedNote, headingText: string): { startLine: number; endLine: number } | null {
  const start = findHeadingLine(parsed, headingText)
  if (start === null) return null
  const target = parsed.headings.find((h) => h.line === start)
  const level = target ? target.level : 0
  let end = parsed.lines.length
  for (const h of parsed.headings) {
    if (h.line > start && h.level <= level) {
      end = h.line - 1
      break
    }
  }
  return { startLine: start, endLine: Math.max(end, start) }
}

/** 行号切片（1-based、含两端），附带截断信息。 */
export function sliceLines(lines: string[], startLine: number, endLine: number, maxChars: number): {
  text: string
  truncated: boolean
  totalChars: number
  sentChars: number
} {
  const start = Math.max(1, Math.floor(startLine))
  const end = Math.min(lines.length, Math.floor(endLine))
  if (end < start) return { text: '', truncated: false, totalChars: 0, sentChars: 0 }
  const picked = lines.slice(start - 1, end)
  let text = picked.join('\n')
  const totalChars = text.length
  let truncated = false
  if (text.length > maxChars) {
    truncated = true
    text = text.slice(0, maxChars)
  }
  return { text, truncated, totalChars, sentChars: text.length }
}
