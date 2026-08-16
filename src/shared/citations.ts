/**
 * 引用格式：稳定、可点击、可追溯的 Vault 来源定位。
 * 规范形式：[vault:<vaultName>/<relPath>#<headingAnchor>:L<start>-L<end>]
 * host 工具输出、client turnTail 解析、测试共用（纯函数、零依赖）。
 */

export interface VaultCitation {
  raw: string
  vaultName: string
  relPath: string
  heading?: string
  startLine?: number
  endLine?: number
}

const CITATION_RE = /\[vault:([^\]\n]+)\]/g

function cleanSeg(seg: string): string {
  return String(seg || '').trim().replace(/^\/+|\/+$/g, '')
}

export function extractCitations(text: string): VaultCitation[] {
  const out: VaultCitation[] = []
  const seen = new Set<string>()
  for (const match of String(text || '').matchAll(CITATION_RE)) {
    const raw = match[0]
    if (seen.has(raw)) continue
    seen.add(raw)
    const inner = match[1] || ''
    const parsed = parseCitationInner(inner, raw)
    if (parsed) out.push(parsed)
  }
  return out
}

export function parseCitationInner(inner: string, raw?: string): VaultCitation | null {
  const body = String(inner || '').trim()
  if (!body) return null
  const lineMatch = body.match(/^(.*?):L(\d{1,7})(?:-L(\d{1,7}))?$/)
  let rest = body
  let startLine: number | undefined
  let endLine: number | undefined
  if (lineMatch) {
    rest = lineMatch[1]
    startLine = Number(lineMatch[2])
    endLine = lineMatch[3] !== undefined ? Number(lineMatch[3]) : startLine
  }
  let heading: string | undefined
  const hashIndex = rest.indexOf('#')
  if (hashIndex >= 0) {
    heading = rest.slice(hashIndex + 1).trim() || undefined
    rest = rest.slice(0, hashIndex)
  }
  const slashIndex = rest.indexOf('/')
  if (slashIndex <= 0) return null
  const vaultName = cleanSeg(rest.slice(0, slashIndex))
  const relPath = cleanSeg(rest.slice(slashIndex + 1))
  if (!vaultName || !relPath) return null
  return { raw: raw ?? '[vault:' + inner + ']', vaultName, relPath, heading, startLine, endLine }
}

export function buildCitation(opts: {
  vaultName: string
  relPath: string
  heading?: string
  startLine?: number
  endLine?: number
}): string {
  const heading = opts.heading ? '#' + String(opts.heading).trim().replace(/\s+/g, '-') : ''
  let lines = ''
  if (opts.startLine !== undefined && opts.endLine !== undefined && opts.endLine !== opts.startLine) {
    lines = ':L' + opts.startLine + '-L' + opts.endLine
  } else if (opts.startLine !== undefined) {
    lines = ':L' + opts.startLine
  }
  return '[vault:' + cleanSeg(opts.vaultName) + '/' + cleanSeg(opts.relPath) + heading + lines + ']'
}

export const CITATION_FORMAT_GUIDE = [
  '引用 Vault 材料时必须使用固定格式，例如 [vault:案件资料/证据分析.md#争议焦点:L42-L58]：',
  '- 必填：vault 名 + 相对路径（相对 Vault 根，正斜杠分隔）',
  '- 可选：标题（#后接标题文本，空格写作-）',
  '- 可选：行号范围（:L起-L止，或单行 :L42）',
  '未确认的内容不得编造引用；笔记明确事实、跨笔记推断、模型自身知识、材料冲突、材料不足五类情况必须分开陈述。',
].join('')
