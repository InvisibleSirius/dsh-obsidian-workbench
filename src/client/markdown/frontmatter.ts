/**
 * Frontmatter 解析为“属性”结构（纯函数，可测试；非完整 YAML，只覆盖 Obsidian 常用形状）。
 * 结构：
 * - key: scalar          → string
 * - key: [a, b]          → 数组（展示为 chips）
 * - key: { k: v }        → 对象（可展开）
 * - key: 继承多行/列表    → 尽力收集为数组
 * 原始 frontmatter 行原样保留（“查看原始 YAML”入口），绝不静默修改。
 */
export type PropertyValue =
  | { kind: 'scalar'; value: string }
  | { kind: 'list'; values: string[] }
  | { kind: 'object'; entries: Array<{ key: string; value: string }> }
  | { kind: 'empty' }

export interface PropertyEntry {
  key: string
  raw: string
  value: PropertyValue
}

function cleanScalar(v: string): string {
  let s = v.trim()
  if (s.length >= 2 && ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'")))) s = s.slice(1, -1)
  return s
}

/** 解析单行 `key: value`（支持裸标量、单行数组/对象）。 */
function parseKeyValue(line: string): { key: string; value: PropertyValue } | null {
  const idx = line.indexOf(':')
  if (idx < 0) return null
  let key = line.slice(0, idx).trim()
  let rest = line.slice(idx + 1).trim()
  // 去除外层引号
  if (key.length >= 2 && ((key.startsWith('"') && key.endsWith('"')) || (key.startsWith("'") && key.endsWith("'")))) key = key.slice(1, -1)
  if (!rest) return { key, value: { kind: 'empty' } }
  // 内联数组 [a, b, c]
  const arrMatch = /^\[(.*)\]$/.exec(rest)
  if (arrMatch) {
    const inner = arrMatch[1].trim()
    const values = inner ? inner.split(',').map(cleanScalar).filter(Boolean) : []
    return { key, value: { kind: 'list', values } }
  }
  // 内联对象 { k: v, k2: v2 }
  const objMatch = /^\{(.*)\}$/.exec(rest)
  if (objMatch) {
    const entries = objMatch[1]
      .trim()
      .split(',')
      .filter(Boolean)
      .map((pair) => {
        const c = pair.indexOf(':')
        if (c < 0) return { key: pair.trim(), value: '' }
        return { key: pair.slice(0, c).trim(), value: cleanScalar(pair.slice(c + 1)) }
      })
    return { key, value: { kind: 'object', entries } }
  }
  return { key, value: { kind: 'scalar', value: cleanScalar(rest) } }
}

/**
 * 从整篇 Markdown 提取 frontmatter 的“属性”结构。
 * @returns { entries, rawLines, hasFrontmatter, fromLine, toLine }
 */
export function parseFrontmatterProperties(content: string): {
  entries: PropertyEntry[]
  rawLines: string[]
  hasFrontmatter: boolean
  fromLine: number
  toLine: number
} {
  const lines = String(content ?? '').split(/\r?\n/)
  if (lines.length === 0 || lines[0].trim() !== '---') {
    return { entries: [], rawLines: [], hasFrontmatter: false, fromLine: -1, toLine: -1 }
  }
  const raw: string[] = []
  let close = -1
  for (let i = 1; i < lines.length; i += 1) {
    const t = lines[i].trim()
    if (t === '---' || t === '...') { close = i; break }
    raw.push(lines[i])
  }
  if (close < 0) return { entries: [], rawLines: [], hasFrontmatter: false, fromLine: -1, toLine: -1 }
  const entries: PropertyEntry[] = []
  // 简单折行收集：continuation 行（以空格开头或 2 空格缩进 `- `）并入上一 key
  let currentKey: string | null = null
  let currentList: string[] | null = null
  for (const line of raw) {
    if (/^[A-Za-z][\w-]*\s*:/.test(line)) {
      // 提交上一个多行列表
      if (currentKey && currentList && currentList.length > 1) {
        entries.push({ key: currentKey, raw: currentKey + ': ' + currentList.join(', '), value: { kind: 'list', values: currentList } })
        currentKey = null
        currentList = null
      }
      const parsed = parseKeyValue(line)
      if (parsed) {
        if (parsed.value.kind === 'empty') { currentKey = parsed.key; currentList = [] }
        else { entries.push({ key: parsed.key, raw: parsed.key + ': ' + line.slice(line.indexOf(':') + 1).trim(), value: parsed.value }) }
      }
      continue
    }
    // 列表续行 `- item`
    const item = /^-\s+(.*)$/.exec(line)
    if (item && currentKey) {
      ;(currentList ??= []).push(cleanScalar(item[1]))
      continue
    }
    // 其它（缩进续行、复杂 YAML）→ 若 currentKey 存在则累加为多行标量
    if (currentKey && currentList && line.trim()) currentList.push(cleanScalar(line))
  }
  if (currentKey && currentList) {
    entries.push({ key: currentKey, raw: currentKey + ': ' + currentList.join(', '), value: currentList.length ? { kind: 'list', values: currentList } : { kind: 'empty' } })
  }
  return { entries, rawLines: raw, hasFrontmatter: true, fromLine: 0, toLine: close }
}

/** 去掉 frontmatter 后的正文（保留 fromLine 之后的原始内容）。 */
export function stripFrontmatter(content: string, toLine: number): string {
  const lines = String(content ?? '').split(/\r?\n/)
  if (toLine < 0 || toLine >= lines.length) return content
  return lines.slice(toLine + 1).join('\n')
}
