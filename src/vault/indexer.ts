/**
 * Vault 本地索引：node:sqlite FTS5（CJK 逐字分词）+ 线性扫描兜底。
 * 索引内容：文件清单、heading、wikilink/mdlink、tag、全文、最近打开。
 * 所有操作相对路径（正斜杠）；DB 文件位于调用方指定的路径。
 */
import { createHash } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { basename, dirname } from 'node:path'
import { parseMarkdown, slugifyHeading } from './markdown.js'
import type { ParsedNote } from './markdown.js'

const CJK_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/g

/** 索引文本预处理：CJK 逐字空格分隔（unicode61 每字一个 token），其余保留。 */
export function indexText(raw: string): string {
  return String(raw ?? '').replace(CJK_RE, ' $& ')
}

/** 查询预处理：CJK 段逐字拆 token、latin 段整词，返回 FTS5 AND 查询串。 */
export function buildFtsQuery(query: string): string {
  const raw = String(query ?? '').trim().slice(0, 200)
  if (!raw) return ''
  const tokens: string[] = []
  let cjkRun = ''
  let latinRun = ''
  const flushCjk = (): void => {
    if (!cjkRun) return
    for (const ch of cjkRun) tokens.push(ch)
    cjkRun = ''
  }
  const flushLatin = (): void => {
    if (!latinRun) return
    for (const word of latinRun.split(/[^A-Za-z0-9_]+/)) {
      if (word) tokens.push(word)
    }
    latinRun = ''
  }
  for (const ch of raw) {
    if (CJK_RE.test(ch)) {
      CJK_RE.lastIndex = 0
      flushLatin()
      cjkRun += ch
    } else if (/[A-Za-z0-9_]/.test(ch)) {
      flushCjk()
      latinRun += ch
    } else {
      flushCjk()
      flushLatin()
    }
  }
  flushCjk()
  flushLatin()
  return tokens.slice(0, 32).map((t) => '"' + t.replace(/"/g, '""') + '"').join(' ')
}

export interface FileRecord {
  path: string
  dir: string
  name: string
  title: string
  mtime: number
  size: number
}

export interface SearchHit {
  path: string
  title: string
  lines: { line: number; text: string }[]
}

export interface IndexStats {
  files: number
  headings: number
  links: number
  tags: number
  lastSyncAt: number | null
  backend: 'sqlite' | 'linear'
  dbPath: string
}

export interface BacklinkHit {
  path: string
  display: string
  heading?: string
  line: number
  kind: string
}

export interface TagEntry {
  tag: string
  count: number
}

export interface IIndex {
  backend: 'sqlite' | 'linear'
  syncAll(forceRebuild: boolean): Promise<IndexStats>
  syncOne(relPath: string, absPath: string, maxBytes: number): Promise<void>
  fileMeta(relPath: string): { mtime: number; size: number } | null
  remove(relPath: string): void
  search(query: string, limit: number): SearchHit[]
  outline(path: string): { level: number; text: string; anchor: string; line: number }[]
  backlinks(path: string): BacklinkHit[]
  allTags(): TagEntry[]
  filesIn(dir: string): { path: string; name: string; dir: string }[]
  allFiles(): FileRecord[]
  recent(limit: number): { path: string; openedAt: number }[]
  touchRecent(path: string): void
  stats(): IndexStats
  close(): void
}

function hashContent(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex').slice(0, 24)
}

function titleOf(parsed: ParsedNote, path: string): string {
  const h1 = parsed.headings.find((h) => h.level === 1)
  if (h1) return h1.text
  const frontTitle = parsed.frontmatter.title
  if (frontTitle && frontTitle.length) return frontTitle[0]
  return basename(path).replace(/\.md$/i, '')
}

/** 解析文件内容为可索引记录（读取失败返回 null，由调用方记录）。 */
export function parseFileRecord(relPath: string, absPath: string, maxBytes: number): {
  parsed: ParsedNote
  title: string
  size: number
  hash: string
} | null {
  try {
    const stat = statSync(absPath)
    if (!stat.isFile()) return null
    if (stat.size > maxBytes) return null
    const buf = readFileSync(absPath)
    if (buf.subarray(0, 8192).includes(0)) return null
    const raw = buf.toString('utf8')
    const parsed = parseMarkdown(raw)
    return { parsed, title: titleOf(parsed, relPath), size: stat.size, hash: hashContent(buf) }
  } catch {
    return null
  }
}

// ───────────────────────── SQLite 实现 ─────────────────────────

const SQL_SCHEMA = [
  'CREATE TABLE IF NOT EXISTS files(',
  'path TEXT PRIMARY KEY, dir TEXT NOT NULL, name TEXT NOT NULL, title TEXT NOT NULL DEFAULT \'\',',
  'mtime INTEGER NOT NULL, size INTEGER NOT NULL, hash TEXT NOT NULL);',
  'CREATE TABLE IF NOT EXISTS headings(path TEXT NOT NULL, level INTEGER, text TEXT, anchor TEXT, line INTEGER);',
  'CREATE INDEX IF NOT EXISTS idx_headings_path ON headings(path);',
  'CREATE TABLE IF NOT EXISTS links(src TEXT NOT NULL, target TEXT NOT NULL, display TEXT, heading TEXT, line INTEGER, kind TEXT);',
  'CREATE INDEX IF NOT EXISTS idx_links_target ON links(target);',
  'CREATE TABLE IF NOT EXISTS tags(path TEXT NOT NULL, tag TEXT NOT NULL);',
  'CREATE INDEX IF NOT EXISTS idx_tags_tag ON tags(tag);',
  'CREATE TABLE IF NOT EXISTS recents(path TEXT PRIMARY KEY, openedAt INTEGER NOT NULL);',
  'CREATE TABLE IF NOT EXISTS docs(path TEXT PRIMARY KEY, raw TEXT NOT NULL);',
  "CREATE VIRTUAL TABLE IF NOT EXISTS fts USING fts5(content, path UNINDEXED, tokenize='unicode61');",
].join('\n')

type SqliteModule = typeof import('node:sqlite')

class SqliteIndex implements IIndex {
  readonly backend = 'sqlite' as const
  private db: import('node:sqlite').DatabaseSync
  private dbPath: string
  private lastSyncAt: number | null = null

  constructor(dbPath: string, DatabaseSync: SqliteModule['DatabaseSync']) {
    this.dbPath = dbPath
    this.db = new DatabaseSync(dbPath)
    this.db.exec('PRAGMA journal_mode = WAL')
    this.db.exec('PRAGMA synchronous = NORMAL')
    this.db.exec(SQL_SCHEMA)
  }

  private upsert(relPath: string, absPath: string, maxBytes: number): void {
    const record = parseFileRecord(relPath, absPath, maxBytes)
    if (!record) {
      this.remove(relPath)
      return
    }
    const { parsed, title, size, hash } = record
    const mtime = statSync(absPath).mtimeMs
    const stmt = this.db.prepare(
      'INSERT INTO files(path,dir,name,title,mtime,size,hash) VALUES(?,?,?,?,?,?,?) ' +
      'ON CONFLICT(path) DO UPDATE SET dir=excluded.dir,name=excluded.name,title=excluded.title,mtime=excluded.mtime,size=excluded.size,hash=excluded.hash',
    )
    stmt.run(relPath, dirname(relPath), basename(relPath), title, mtime, size, hash)
    this.db.prepare('DELETE FROM headings WHERE path=?').run(relPath)
    this.db.prepare('DELETE FROM links WHERE src=?').run(relPath)
    this.db.prepare('DELETE FROM tags WHERE path=?').run(relPath)
    this.db.prepare('DELETE FROM docs WHERE path=?').run(relPath)
    this.db.prepare('DELETE FROM fts WHERE path=?').run(relPath)
    const insHeading = this.db.prepare('INSERT INTO headings(path,level,text,anchor,line) VALUES(?,?,?,?,?)')
    for (const h of parsed.headings) insHeading.run(relPath, h.level, h.text, h.anchor, h.line)
    const insLink = this.db.prepare('INSERT INTO links(src,target,display,heading,line,kind) VALUES(?,?,?,?,?,?)')
    for (const l of parsed.links) insLink.run(relPath, l.target, l.display, l.heading ?? null, l.line, l.kind)
    const insTag = this.db.prepare('INSERT INTO tags(path,tag) VALUES(?,?)')
    for (const t of parsed.tags) insTag.run(relPath, t)
    const raw = parsed.lines.join('\n')
    this.db.prepare('INSERT INTO docs(path,raw) VALUES(?,?)').run(relPath, raw)
    // FTS 覆盖：正文 + 相对路径 + 标题 + tags（标题/路径/tag/frontmatter 均可检索；
    // docs.raw 保持纯原文，供片段与行号定位，不掺入这些辅助 token）。
    this.db.prepare('INSERT INTO fts(content,path) VALUES(?,?)').run(
      indexText(raw + '\n' + relPath + '\n' + title + '\n' + parsed.tags.join(' ')),
      relPath,
    )
  }

  async syncAll(): Promise<IndexStats> {
    return this.stats()
  }

  async syncOne(relPath: string, absPath: string, maxBytes: number): Promise<void> {
    this.upsert(relPath, absPath, maxBytes)
    this.lastSyncAt = Date.now()
  }

  fileMeta(relPath: string): { mtime: number; size: number } | null {
    const row = this.db.prepare('SELECT mtime,size FROM files WHERE path=?').get(relPath) as { mtime: number; size: number } | undefined
    return row ?? null
  }

  remove(relPath: string): void {
    this.db.prepare('DELETE FROM files WHERE path=?').run(relPath)
    this.db.prepare('DELETE FROM headings WHERE path=?').run(relPath)
    this.db.prepare('DELETE FROM links WHERE src=?').run(relPath)
    this.db.prepare('DELETE FROM tags WHERE path=?').run(relPath)
    this.db.prepare('DELETE FROM docs WHERE path=?').run(relPath)
    this.db.prepare('DELETE FROM fts WHERE path=?').run(relPath)
  }

  search(query: string, limit: number): SearchHit[] {
    const ftsQuery = buildFtsQuery(query)
    const hits: SearchHit[] = []
    if (!ftsQuery) return hits
    const rows = this.db.prepare(
      'SELECT f.path, d.raw FROM fts f JOIN docs d ON d.path=f.path WHERE fts MATCH ? LIMIT ?',
    ).all(ftsQuery, Math.min(Math.max(limit, 1), 100)) as { path: string; raw: string }[]
    const needle = String(query).trim()
    for (const row of rows) {
      const rawLines = row.raw.split('\n')
      let anchor = needle
      if (CJK_RE.test(needle)) {
        CJK_RE.lastIndex = 0
        const cjkMatch = needle.match(CJK_RE)
        anchor = cjkMatch ? cjkMatch[0] : needle
      }
      let foundLine = 1
      for (let i = 0; i < rawLines.length; i += 1) {
        if (rawLines[i].includes(anchor)) {
          foundLine = i + 1
          break
        }
      }
      const from = Math.max(0, foundLine - 2)
      const to = Math.min(rawLines.length, foundLine + 1)
      const lines: { line: number; text: string }[] = []
      for (let i = from; i < to; i += 1) lines.push({ line: i + 1, text: rawLines[i].slice(0, 200) })
      const titleRow = this.db.prepare('SELECT title FROM files WHERE path=?').get(row.path) as { title?: string } | undefined
      hits.push({ path: row.path, title: titleRow?.title ?? basename(row.path), lines })
    }
    return hits
  }

  outline(path: string): { level: number; text: string; anchor: string; line: number }[] {
    return this.db.prepare('SELECT level,text,anchor,line FROM headings WHERE path=? ORDER BY line').all(path) as never
  }

  backlinks(path: string): BacklinkHit[] {
    // 目标笔记不存在 → 无反向链接（不暴露悬挂引用）
    const targetExists = this.db.prepare('SELECT 1 FROM files WHERE path=? OR path=?').get(path, path.replace(/\\.md$/i, '') + '.md')
    if (!targetExists) return []
    const candidates = linkTargetCandidates(path)
    const out: BacklinkHit[] = []
    const seen = new Set<string>()
    for (const c of candidates) {
      const rows = this.db.prepare("SELECT src,target,display,heading,line,kind FROM links WHERE target=? AND src IN (SELECT path FROM files)").all(c) as unknown as { src: string; display: string; heading: string | null; line: number; kind: string }[]
      for (const row of rows) {
        const key = row.src + ':' + row.line
        if (seen.has(key)) continue
        seen.add(key)
        out.push({ path: row.src, display: row.display, heading: row.heading ?? undefined, line: row.line, kind: row.kind })
      }
    }
    out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : a.line - b.line))
    return out
  }

  allTags(): TagEntry[] {
    return this.db.prepare('SELECT tag, COUNT(*) AS count FROM tags GROUP BY tag ORDER BY count DESC, tag').all() as unknown as TagEntry[]
  }

  filesIn(dir: string): { path: string; name: string; dir: string }[] {
    const prefix = dir ? dir + '/' : ''
    const rows = this.db.prepare(
      'SELECT path,name,dir FROM files WHERE dir=? OR (dir LIKE ? AND dir NOT LIKE ?) ORDER BY path',
    ).all(dir, prefix + '%', prefix + '%/%') as { path: string; name: string; dir: string }[]
    return rows
  }

  allFiles(): FileRecord[] {
    return this.db.prepare('SELECT path,dir,name,title,mtime,size FROM files ORDER BY mtime DESC').all() as unknown as FileRecord[]
  }

  recent(limit: number): { path: string; openedAt: number }[] {
    return this.db.prepare('SELECT path,openedAt FROM recents ORDER BY openedAt DESC LIMIT ?').all(Math.min(Math.max(limit, 1), 200)) as never
  }

  touchRecent(path: string): void {
    this.db.prepare('INSERT INTO recents(path,openedAt) VALUES(?,?) ON CONFLICT(path) DO UPDATE SET openedAt=excluded.openedAt').run(path, Date.now())
  }

  stats(): IndexStats {
    const count = (sql: string): number => (this.db.prepare(sql).get() as { n: number }).n
    return {
      files: count('SELECT COUNT(*) AS n FROM files'),
      headings: count('SELECT COUNT(*) AS n FROM headings'),
      links: count('SELECT COUNT(*) AS n FROM links'),
      tags: count('SELECT COUNT(*) AS n FROM tags'),
      lastSyncAt: this.lastSyncAt,
      backend: 'sqlite',
      dbPath: this.dbPath,
    }
  }

  close(): void {
    try {
      this.db.close()
    } catch {
      /* ignore */
    }
  }
}

/** 反链目标候选：目标笔记的 relPath/无扩展名/文件名/尾部后缀 + 规范化。 */
export function linkTargetCandidates(notePath: string): string[] {
  const p = String(notePath || '').replace(/\\/g, '/').replace(/^\.\//, '')
  const noExt = p.replace(/\.md$/i, '')
  const name = basename(p).replace(/\.md$/i, '')
  const candidates = new Set<string>()
  const add = (t: string): void => {
    const c = t.replace(/^\.\//, '')
    if (c) candidates.add(c)
  }
  add(p)
  add(noExt)
  add(name)
  const parts = p.split('/')
  for (let i = 1; i < parts.length; i += 1) {
    add(parts.slice(i).join('/'))
    add(parts.slice(i).join('/').replace(/\.md$/i, ''))
  }
  return [...candidates]
}

// ───────────────────────── 线性兜底实现 ─────────────────────────

class LinearIndex implements IIndex {
  readonly backend = 'linear' as const
  private docs = new Map<string, { raw: string; parsed: ParsedNote; title: string; mtime: number; size: number }>()
  private recents = new Map<string, number>()
  private lastSyncAt: number | null = null

  async syncAll(): Promise<IndexStats> {
    return this.stats()
  }

  async syncOne(relPath: string, absPath: string, maxBytes: number): Promise<void> {
    const record = parseFileRecord(relPath, absPath, maxBytes)
    if (!record) {
      this.remove(relPath)
      return
    }
    const { parsed, title, size } = record
    this.docs.set(relPath, { raw: parsed.lines.join('\n'), parsed, title, mtime: Math.floor(statSync(absPath).mtimeMs), size })
    this.lastSyncAt = Date.now()
  }

  fileMeta(relPath: string): { mtime: number; size: number } | null {
    const doc = this.docs.get(relPath)
    return doc ? { mtime: doc.mtime, size: doc.size } : null
  }

  remove(relPath: string): void {
    this.docs.delete(relPath)
  }

  search(query: string, limit: number): SearchHit[] {
    const needle = String(query).trim().toLowerCase()
    const out: SearchHit[] = []
    for (const [path, doc] of this.docs) {
      const idx = doc.raw.toLowerCase().indexOf(needle)
      if (idx < 0) continue
      const rawLines = doc.raw.split('\n')
      let foundLine = 1
      let acc = 0
      for (let i = 0; i < rawLines.length; i += 1) {
        acc += rawLines[i].length + 1
        if (acc > idx) {
          foundLine = i + 1
          break
        }
      }
      const lines = rawLines.slice(Math.max(0, foundLine - 2), foundLine + 1).map((text, i) => ({
        line: Math.max(0, foundLine - 2) + i + 1,
        text: text.slice(0, 200),
      }))
      out.push({ path, title: doc.title, lines })
      if (out.length >= limit) break
    }
    return out
  }

  outline(path: string): { level: number; text: string; anchor: string; line: number }[] {
    const doc = this.docs.get(path)
    return doc ? doc.parsed.headings.map((h) => ({ level: h.level, text: h.text, anchor: h.anchor, line: h.line })) : []
  }

  backlinks(path: string): BacklinkHit[] {
    if (!this.docs.has(path) && !this.docs.has(path.replace(/\\.md$/i, '') + '.md')) return []
    const candidates = new Set(linkTargetCandidates(path))
    const out: BacklinkHit[] = []
    for (const [src, doc] of this.docs) {
      if (src === path) continue
      if (!this.docs.has(src)) continue
      for (const l of doc.parsed.links) {
        if (candidates.has(l.target.replace(/^\.\//, ''))) {
          out.push({ path: src, display: l.display, heading: l.heading, line: l.line, kind: l.kind })
        }
      }
    }
    return out
  }

  allTags(): TagEntry[] {
    const counts = new Map<string, number>()
    for (const doc of this.docs.values()) {
      for (const t of doc.parsed.tags) counts.set(t, (counts.get(t) ?? 0) + 1)
    }
    return [...counts.entries()].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count || (a.tag < b.tag ? -1 : 1))
  }

  filesIn(dir: string): { path: string; name: string; dir: string }[] {
    const out: { path: string; name: string; dir: string }[] = []
    for (const path of this.docs.keys()) {
      if (!dir || dirname(path) === dir) out.push({ path, name: basename(path), dir: dirname(path) })
    }
    return out.sort((a, b) => (a.path < b.path ? -1 : 1))
  }

  allFiles(): FileRecord[] {
    return [...this.docs.entries()].map(([path, doc]) => ({
      path, dir: dirname(path), name: basename(path), title: doc.title, mtime: doc.mtime, size: doc.size,
    }))
  }

  recent(limit: number): { path: string; openedAt: number }[] {
    return [...this.recents.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([path, openedAt]) => ({ path, openedAt }))
  }

  touchRecent(path: string): void {
    this.recents.set(path, Date.now())
  }

  stats(): IndexStats {
    return {
      files: this.docs.size,
      headings: 0,
      links: 0,
      tags: 0,
      lastSyncAt: this.lastSyncAt,
      backend: 'linear',
      dbPath: '',
    }
  }

  close(): void {
    this.docs.clear()
  }
}

export async function createIndex(dbPath: string): Promise<IIndex> {
  try {
    const mod = await import('node:sqlite')
    return new SqliteIndex(dbPath, mod.DatabaseSync)
  } catch {
    return new LinearIndex()
  }
}

export { slugifyHeading as slugifyHeadingExport }
