/**
 * VaultService：插件核心编排层。
 * 职责：Vault 生命周期（授权/激活/切换）、索引（懒构建+增量+监听+重建）、
 * 只读访问（列表/读取/检索/大纲/反链/标签/元数据/最近/附件/上下文包）、
 * 受控写入委托 write.ts、会话上下文总线。
 */
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, watch, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, normalize, resolve } from 'node:path'
import type { SettingsScope } from '@deepseek-ai/dsh-settings'
import { createIndex } from './indexer.js'
import type { IIndex, IndexStats } from './indexer.js'
import { parseMarkdown, headingSection, sliceLines, findHeadingLine } from './markdown.js'
import {
  PathError,
  assertReadableFile,
  isExcluded,
  normalizeRelPath,
  READABLE_IMAGE_EXT,
  resolveReadPath,
  resolveWritePath,
  sniffBinary,
} from './paths.js'
import { buildCitation } from '../shared/citations.js'
import type { ContextEntry } from './context-bus.js'
import { createNote, appendNote, updateNote, sha256 } from './write.js'
import type { WriteResult } from './write.js'
import type { VaultEntry, WorkbenchConfig } from './config.js'
import { DEFAULT_EXCLUDED_DIRS } from './paths.js'

export type ToolOk<T> = { ok: true } & T
export type ToolErr = { ok: false; code: string; message: string }
export type ToolResult<T> = ToolOk<T> | ToolErr

export type ProposalMode = 'replace' | 'append' | 'create'

export interface ProposalRecord {
  proposalId: string
  sessionId: string
  requestId?: string
  vaultId: string
  path: string
  mode: ProposalMode
  selectionStart?: number
  selectionEnd?: number
  oldText: string
  newText: string
  reason: string
  expectedHash: string
  createdAt: number
  status: 'pending' | 'accepted' | 'rejected'
}

export interface ProposalOwner {
  sessionId?: string
  requestId?: string
}

export function vaultIdFor(root: string): string {
  return createHash('sha256').update(root).digest('hex').slice(0, 16)
}

/**
 * 剥离 Obsidian 阅读/实时预览视图中混入选区的界面元素文字。
 * 已知噪音：代码块右上角"复制"按钮（选区捕获时按钮文字会随代码块一起被选中）。
 * 仅在代码块 fence 后紧跟独立一行"复制/Copy"时剥离，避免误伤正文。
 */
export function stripUiNoise(text: string): string {
  return text.replace(/(```[^\n]*\n)(复制|Copy)\n/g, '$1')
}

/**
 * 诊断辅助：定位选区文本与文件内容的首处差异并给出两侧上下文。
 * 先取选区前缀作锚点定位候选起点，再向后比较出首个差异字符。
 */
export function firstDiffHint(content: string, text: string): string {
  let anchorLen = 40
  let anchor = text.slice(0, anchorLen)
  let idx = content.indexOf(anchor)
  while (idx < 0 && anchorLen > 8) {
    anchorLen -= 4
    anchor = text.slice(0, anchorLen)
    idx = content.indexOf(anchor)
  }
  if (idx < 0) return '无法在文件中定位选区起点（差异过大，建议重新选择后重试）。'
  let i = 0
  while (idx + i < content.length && i < text.length && content[idx + i] === text[i]) i++
  const ctx = (s: string, p: number, end: number) => JSON.stringify(s.slice(Math.max(0, p - 14), end))
  return `首处差异在字符 ${i} 附近：文件侧 …${ctx(content, idx + i, idx + i + 28)}…，选区侧 …${ctx(text, i, i + 28)}…`
}

function dshHome(): string {
  return process.env.DSH_HOME || join(homedir(), '.dsh')
}

export interface VaultServiceDeps {
  config: SettingsScope<WorkbenchConfig>
  approval: unknown
  logger?: { info(msg: string): void; warn(msg: string): void }
}

interface ActiveVault {
  entry: VaultEntry
  index: IIndex | null
  pendingIndex: Promise<IIndex> | null
  watcher: ReturnType<typeof import('node:fs').watch> | null
  sweepTimer: ReturnType<typeof setInterval> | null
  syncing: boolean
  rebuildPromise: Promise<IndexStats> | null
}

export class VaultService {
  private readonly deps: VaultServiceDeps
  private vaults = new Map<string, ActiveVault>()
  private readonly excludedDirs: string[]
  private closed = false

  constructor(deps: VaultServiceDeps) {
    this.deps = deps
    const cfg = deps.config.get()
    this.excludedDirs = [...DEFAULT_EXCLUDED_DIRS, ...cfg.excludeDirs]
  }

  private log(msg: string): void {
    try {
      this.deps.logger?.info('[obsidian-workbench] ' + msg)
    } catch {
      /* ignore */
    }
  }

  // ── 配置 ──

  config(): WorkbenchConfig {
    return this.deps.config.get()
  }

  async saveConfig(patch: Partial<WorkbenchConfig>): Promise<WorkbenchConfig> {
    await this.deps.config.update(patch)
    return this.deps.config.get()
  }

  // ── Vault 生命周期 ──

  listVaults(): VaultEntry[] {
    return this.config().vaults
  }

  activeVault(): VaultEntry | null {
    const cfg = this.config()
    const active = cfg.vaults.find((v) => v.id === cfg.activeVaultId)
    return active ?? cfg.vaults[0] ?? null
  }

  vaultById(id: string): VaultEntry | null {
    return this.config().vaults.find((v) => v.id === id) ?? null
  }

  async addVault(inputPath: string, name: string, confirm: boolean): Promise<ToolResult<{ vault: VaultEntry }>> {
    const raw = String(inputPath || '').trim()
    if (!raw) return { ok: false, code: 'invalid_path', message: '路径为空' }
    if (!confirm) {
      return { ok: false, code: 'unconfirmed', message: '必须由用户明确确认后才授权该目录（confirm=true）。' }
    }
    let root: string
    try {
      root = normalizeUnicode(resolve(raw))
      const stat = statSync(root)
      if (!stat.isDirectory()) return { ok: false, code: 'not_found', message: '不是目录：' + raw }
    } catch {
      return { ok: false, code: 'not_found', message: '目录不存在：' + raw }
    }
    // 授权根必须是真实路径（拒绝经符号链接授权的根，防后续混淆）
    let real: string
    try {
      real = normalizeUnicode(realpathSync(root))
    } catch {
      return { ok: false, code: 'read_error', message: '无法解析真实路径：' + raw }
    }
    const id = vaultIdFor(real)
    const cfg = this.config()
    if (cfg.vaults.some((v) => v.id === id)) {
      return { ok: false, code: 'exists', message: '该 Vault 已授权：' + real }
    }
    const entry: VaultEntry = {
      id,
      name: name.trim() || basename(real) || real,
      path: raw,
      root: real,
      confirmed: true,
      allowWrite: false,
      addedAt: Date.now(),
    }
    await this.saveConfig({ vaults: [...cfg.vaults, entry] })
    void this.ensureIndex(entry).catch(() => {})
    return { ok: true, vault: entry }
  }

  async removeVault(id: string): Promise<ToolResult<{ removed: string }>> {
    const cfg = this.config()
    const target = cfg.vaults.find((v) => v.id === id)
    if (!target) return { ok: false, code: 'not_found', message: 'Vault 不存在' }
    await this.closeVault(id)
    const next = cfg.vaults.filter((v) => v.id !== id)
    await this.saveConfig({
      vaults: next,
      activeVaultId: cfg.activeVaultId === id ? (next[0]?.id ?? '') : cfg.activeVaultId,
    })
    return { ok: true, removed: id }
  }

  async activateVault(id: string): Promise<ToolResult<{ active: string }>> {
    const vault = this.vaultById(id)
    if (!vault) return { ok: false, code: 'not_found', message: 'Vault 不存在' }
    if (!vault.confirmed) return { ok: false, code: 'unconfirmed', message: 'Vault 未经用户确认授权' }
    await this.saveConfig({ activeVaultId: id })
    void this.ensureIndex(vault).catch(() => {})
    return { ok: true, active: id }
  }

  async setWriteMode(vaultId: string, allowWrite: boolean, writeMode: 'off' | 'ask'): Promise<ToolResult<{ ok: true }>> {
    const cfg = this.config()
    const vaults = cfg.vaults.map((v) => (v.id === vaultId ? { ...v, allowWrite } : v))
    await this.saveConfig({ vaults, writeMode })
    return { ok: true }
  }

  private async closeVault(id: string): Promise<void> {
    const active = this.vaults.get(id)
    if (!active) return
    if (active.watcher) {
      try {
        active.watcher.close()
      } catch {
        /* ignore */
      }
    }
    if (active.sweepTimer) clearInterval(active.sweepTimer)
    // 尚未完成初始化的索引：等它建完再关（关闭操作幂等、容错）。
    if (active.pendingIndex) {
      const pending = active.pendingIndex
      active.pendingIndex = null
      void pending.then((ix) => {
        try {
          ix.close()
        } catch {
          /* ignore */
        }
      }).catch(() => {})
    }
    if (active.index) {
      try {
        active.index.close()
      } catch {
        /* ignore */
      }
    }
    this.vaults.delete(id)
  }

  // ── 索引 ──

  private dbPathFor(entry: VaultEntry): string {
    const dir = join(dshHome(), 'storages', 'obsidian-workbench')
    mkdirSync(dir, { recursive: true })
    return join(dir, entry.id + '.db')
  }

  private excluded(relPath: string): boolean {
    const cfg = this.config()
    return isExcluded(relPath, this.excludedDirs, cfg.excludePatterns)
  }

  private async ensureIndex(entry: VaultEntry): Promise<ActiveVault> {
    const existing = this.vaults.get(entry.id)
    if (existing && existing.index) return existing
    // 先注册记录再异步建库：dispose 可以立刻接管，杜绝
    // “建库/定时器在 dispose 之后才完成”造成的事件循环泄漏。
    const active: ActiveVault =
      existing ??
      { entry, index: null, pendingIndex: null, watcher: null, sweepTimer: null, syncing: false, rebuildPromise: null }
    this.vaults.set(entry.id, active)
    if (!active.pendingIndex) {
      active.pendingIndex = createIndex(this.dbPathFor(entry)).catch((error) => {
        active.pendingIndex = null
        throw error
      })
    }
    const index = await active.pendingIndex
    active.pendingIndex = null
    if (this.closed || !this.vaults.has(entry.id)) {
      try {
        index.close()
      } catch {
        /* ignore */
      }
      return active
    }
    active.index = index
    const cfg = this.config()
    if (cfg.watchEnabled) {
      try {
        active.watcher = watchRecursive(entry.root, () => {
          void this.syncActive(entry.id)
        })
      } catch {
        this.log('watcher 启动失败（回退轮询）：' + entry.root)
      }
    }
    active.sweepTimer = setInterval(() => {
      void this.syncActive(entry.id)
    }, 60 * 1000)
    void this.rebuild(entry.id).catch(() => {})
    return active
  }

  /** 走查 + 增量同步（stat 快筛，内容哈希比对在 indexer 内）。 */
  async rebuild(vaultId: string): Promise<ToolResult<IndexStats>> {
    const vault = this.vaultById(vaultId)
    if (!vault) return { ok: false, code: 'not_found', message: 'Vault 不存在' }
    const active = this.vaults.get(vaultId) ?? (await this.ensureIndex(vault))
    const index = active.index
    if (!index) return { ok: false, code: 'shutting_down', message: '服务已关闭，索引不可用' }
    if (active.syncing) {
      const stats = await (active.rebuildPromise ?? Promise.resolve(index.stats()))
      return { ok: true, ...stats }
    }
    active.syncing = true
    active.rebuildPromise = (async () => {
      const cfg = this.config()
      const seen = new Set<string>()
      const started = Date.now()
      let changed = 0
      for (const rel of walkMarkdownFiles(vault.root, (rel) => this.excluded(rel))) {
        if (this.closed) throw new Error('service closed during rebuild')
        seen.add(rel)
        const abs = join(vault.root, rel)
        try {
          const stat = statSync(abs)
          const before = index.fileMeta(rel)
          if (before && before.mtime === Math.floor(stat.mtimeMs) && before.size === stat.size) continue
          await index.syncOne(rel, abs, cfg.maxFileBytes)
          changed += 1
        } catch {
          /* 读取失败的跳过，状态不伪造 */
        }
      }
      // 删除检测：索引中已不存在于磁盘的文件
      if (this.closed) throw new Error('service closed during rebuild')
      for (const file of index.allFiles()) {
        if (!seen.has(file.path)) index.remove(file.path)
      }
      this.log('rebuild done: files=' + seen.size + ' changed=' + changed + ' ms=' + (Date.now() - started))
      return index.stats()
    })().finally(() => {
      active.syncing = false
      active.rebuildPromise = null
    })
    const stats = await active.rebuildPromise
    return { ok: true, ...stats }
  }

  private async syncActive(vaultId: string): Promise<void> {
    try {
      await this.rebuild(vaultId)
    } catch {
      /* ignore */
    }
  }

  indexStatus(vaultId: string): IndexStats | null {
    const vault = this.vaultById(vaultId)
    if (!vault) return null
    const active = this.vaults.get(vaultId)
    if (!active?.index) return null
    return active.index.stats()
  }

  /** Gate 1：该 Vault 当前是否正在建立/重建索引（供客户端展示"正在建立索引"状态）。 */
  isIndexing(vaultId: string): boolean {
    const active = this.vaults.get(vaultId)
    return !!active && (active.syncing || (!active.index && !!active.pendingIndex))
  }

  private async activeIndex(vault: VaultEntry): Promise<IIndex> {
    const active = await this.ensureIndex(vault)
    if (!active.index) throw new Error('obsidian-workbench: 索引不可用（服务已关闭）')
    return active.index
  }

  // ── 只读访问 ──

  /** 目录树（实时目录直读，不依赖索引）。 */
  async tree(vaultId: string, dirRel: string): Promise<ToolResult<{ dir: string; dirs: { name: string; rel: string }[]; files: { name: string; rel: string; size: number; mtime: number; ext: string }[] }>> {
    const vault = this.vaultById(vaultId)
    if (!vault) return { ok: false, code: 'not_found', message: 'Vault 不存在' }
    try {
      const rel = dirRel ? normalizeRelPath(dirRel) : ''
      const { abs } = rel ? resolveReadPath(vault.root, rel) : { abs: vault.root }
      const entries = readdirSync(abs, { withFileTypes: true })
      const dirs: { name: string; rel: string }[] = []
      const files: { name: string; rel: string; size: number; mtime: number; ext: string }[] = []
      for (const entry of entries) {
        const childRel = rel ? rel + '/' + entry.name : entry.name
        if (this.excluded(childRel)) continue
        if (entry.isDirectory()) {
          dirs.push({ name: entry.name, rel: childRel })
        } else if (entry.isFile()) {
          const st = statSync(join(abs, entry.name))
          files.push({
            name: entry.name,
            rel: childRel,
            size: st.size,
            mtime: Math.floor(st.mtimeMs),
            ext: extOf(entry.name),
          })
        }
      }
      dirs.sort((a, b) => a.name.localeCompare(b.name, 'zh'))
      files.sort((a, b) => a.name.localeCompare(b.name, 'zh'))
      return { ok: true, dir: rel, dirs, files }
    } catch (error) {
      return errOf(error)
    }
  }

  /** 读取笔记（支持 heading / 行号切片 / 字符上限）。 */
  async readNote(vaultId: string, relPath: string, opts: {
    heading?: string
    startLine?: number
    endLine?: number
    maxChars?: number
  }): Promise<ToolResult<{
    vaultId: string
    vaultName: string
    relPath: string
    title: string
    startLine: number
    endLine: number
    totalLines: number
    chars: number
    totalChars: number
    truncated: boolean
    text: string
    citation: string
    outline: { level: number; text: string; anchor: string; line: number }[]
  }>> {
    const vault = this.vaultById(vaultId)
    if (!vault) return { ok: false, code: 'not_found', message: 'Vault 不存在' }
    try {
      const { abs, rel } = resolveReadPath(vault.root, relPath)
      assertReadableFile(abs, this.config().maxFileBytes)
      const buf = readFileSync(abs)
      if (sniffBinary(buf)) return { ok: false, code: 'binary_file', message: '二进制文件不能作为笔记读取：' + rel }
      const raw = buf.toString('utf8')
      const parsed = parseMarkdown(raw)
      const title = parsed.headings.find((h) => h.level === 1)?.text
        ?? (parsed.frontmatter.title && parsed.frontmatter.title[0])
        ?? basename(rel).replace(/\.md$/i, '')
      const maxChars = Math.max(1, Math.min(opts.maxChars ?? this.config().maxContextChars, 200000))
      let startLine = 1
      let endLine = parsed.lines.length
      let headingAnchor: string | undefined
      if (opts.heading) {
        const section = headingSection(parsed, opts.heading)
        if (!section) return { ok: false, code: 'heading_not_found', message: '未找到标题：' + opts.heading }
        startLine = section.startLine
        endLine = section.endLine
        const h = parsed.headings.find((x) => x.line === section.startLine)
        headingAnchor = h?.anchor
      } else if (opts.startLine !== undefined || opts.endLine !== undefined) {
        startLine = Math.max(1, Math.floor(opts.startLine ?? 1))
        endLine = Math.min(parsed.lines.length, Math.floor(opts.endLine ?? parsed.lines.length))
      }
      const sliced = sliceLines(parsed.lines, startLine, endLine, maxChars)
      return {
        ok: true,
        vaultId: vault.id,
        vaultName: vault.name,
        relPath: rel,
        title,
        startLine,
        endLine: Math.min(endLine, parsed.lines.length),
        totalLines: parsed.lines.length,
        chars: sliced.sentChars,
        totalChars: sliced.totalChars,
        truncated: sliced.truncated,
        text: sliced.text,
        citation: buildCitation({
          vaultName: vault.name,
          relPath: rel,
          heading: opts.heading || (headingAnchor ? parsed.headings.find((x) => x.anchor === headingAnchor)?.text : undefined),
          startLine,
          endLine: Math.min(endLine, parsed.lines.length),
        }),
        outline: parsed.headings.map((h) => ({ level: h.level, text: h.text, anchor: h.anchor, line: h.line })),
      }
    } catch (error) {
      return errOf(error)
    }
  }

  async search(vaultId: string, query: string, limit: number): Promise<ToolResult<{ query: string; total: number; hits: { path: string; title: string; lines: { line: number; text: string }[]; citation: string }[] }>> {
    const vault = this.vaultById(vaultId)
    if (!vault) return { ok: false, code: 'not_found', message: 'Vault 不存在' }
    const q = String(query || '').trim()
    if (!q) return { ok: false, code: 'invalid_query', message: '查询为空' }
    const index = await this.activeIndex(vault)
    const max = Math.min(Math.max(limit || this.config().maxSearchResults, 1), 200)
    const hits = index.search(q, max)
    return {
      ok: true,
      query: q,
      total: hits.length,
      hits: hits.map((h) => ({
        path: h.path,
        title: h.title,
        lines: h.lines,
        citation: buildCitation({ vaultName: vault.name, relPath: h.path, startLine: h.lines[0]?.line }),
      })),
    }
  }

  async outline(vaultId: string, relPath: string): Promise<ToolResult<{ relPath: string; headings: { level: number; text: string; anchor: string; line: number }[] }>> {
    const vault = this.vaultById(vaultId)
    if (!vault) return { ok: false, code: 'not_found', message: 'Vault 不存在' }
    const rel = normalizeRelPath(relPath)
    const index = await this.activeIndex(vault)
    const headings = index.outline(rel)
    return { ok: true, relPath: rel, headings }
  }

  async backlinks(vaultId: string, relPath: string): Promise<ToolResult<{ relPath: string; links: { path: string; display: string; heading?: string; line: number; kind: string; citation: string }[] }>> {
    const vault = this.vaultById(vaultId)
    if (!vault) return { ok: false, code: 'not_found', message: 'Vault 不存在' }
    const rel = normalizeRelPath(relPath)
    const index = await this.activeIndex(vault)
    const links = index.backlinks(rel)
    return {
      ok: true,
      relPath: rel,
      links: links.map((l) => ({
        path: l.path,
        display: l.display,
        heading: l.heading,
        line: l.line,
        kind: l.kind,
        citation: buildCitation({ vaultName: vault.name, relPath: l.path, startLine: l.line }),
      })),
    }
  }

  async tags(vaultId: string): Promise<ToolResult<{ tags: { tag: string; count: number }[] }>> {
    const vault = this.vaultById(vaultId)
    if (!vault) return { ok: false, code: 'not_found', message: 'Vault 不存在' }
    const index = await this.activeIndex(vault)
    return { ok: true, tags: index.allTags() }
  }

  async metadata(vaultId: string, relPath: string): Promise<ToolResult<{
    relPath: string
    title: string
    frontmatter: Record<string, string[]>
    hasFrontmatter: boolean
    tags: string[]
    headings: number
    links: number
    lines: number
    size: number
    mtime: number | null
    citation: string
  }>> {
    const vault = this.vaultById(vaultId)
    if (!vault) return { ok: false, code: 'not_found', message: 'Vault 不存在' }
    try {
      const { abs, rel } = resolveReadPath(vault.root, relPath)
      assertReadableFile(abs, this.config().maxFileBytes)
      const buf = readFileSync(abs)
      if (sniffBinary(buf)) return { ok: false, code: 'binary_file', message: '二进制文件：' + rel }
      const parsed = parseMarkdown(buf.toString('utf8'))
      const title = parsed.headings.find((h) => h.level === 1)?.text
        ?? (parsed.frontmatter.title && parsed.frontmatter.title[0])
        ?? basename(rel).replace(/\.md$/i, '')
      return {
        ok: true,
        relPath: rel,
        title,
        frontmatter: parsed.frontmatter,
        hasFrontmatter: parsed.hasFrontmatter,
        tags: parsed.tags,
        headings: parsed.headings.length,
        links: parsed.links.length,
        lines: parsed.lines.length,
        size: buf.length,
        mtime: Math.floor(statSync(abs).mtimeMs),
        citation: buildCitation({ vaultName: vault.name, relPath: rel }),
      }
    } catch (error) {
      return errOf(error)
    }
  }

  async recent(vaultId: string, limit: number): Promise<ToolResult<{ recent: { path: string; openedAt: number; title: string }[] }>> {
    const vault = this.vaultById(vaultId)
    if (!vault) return { ok: false, code: 'not_found', message: 'Vault 不存在' }
    const index = await this.activeIndex(vault)
    const rows = index.recent(limit || 20)
    return {
      ok: true,
      recent: rows.map((r) => ({
        path: r.path,
        openedAt: r.openedAt,
        title: index.outline(r.path).find((h) => h.level === 1)?.text ?? basename(r.path),
      })),
    }
  }

  /** 打开笔记：记录最近 + 返回定位信息（供 UI 使用）。 */
  async openNote(vaultId: string, relPath: string, heading?: string): Promise<ToolResult<{ vaultId: string; vaultName: string; relPath: string; heading?: string; citation: string }>> {
    const vault = this.vaultById(vaultId)
    if (!vault) return { ok: false, code: 'not_found', message: 'Vault 不存在' }
    try {
      const { rel } = resolveReadPath(vault.root, relPath)
      const index = await this.activeIndex(vault)
      index.touchRecent(rel)
      return {
        ok: true,
        vaultId: vault.id,
        vaultName: vault.name,
        relPath: rel,
        heading,
        citation: buildCitation({ vaultName: vault.name, relPath: rel, heading }),
      }
    } catch (error) {
      return errOf(error)
    }
  }

  /** 笔记目录内的附件清单（附件=同目录非 .md 文件，第一阶段）。 */
  async attachments(vaultId: string, relPath: string): Promise<ToolResult<{ attachments: { name: string; rel: string; ext: string; size: number }[] }>> {
    const vault = this.vaultById(vaultId)
    if (!vault) return { ok: false, code: 'not_found', message: 'Vault 不存在' }
    try {
      const { abs, rel } = resolveReadPath(vault.root, relPath)
      const dir = dirname(abs)
      const dirRel = rel.includes('/') ? dirname(rel) : ''
      const out: { name: string; rel: string; ext: string; size: number }[] = []
      for (const name of readdirSync(dir)) {
        const childRel = dirRel ? dirRel + '/' + name : name
        if (this.excluded(childRel)) continue
        if (/\.md$/i.test(name)) continue
        const childAbs = join(dir, name)
        try {
          const st = statSync(childAbs)
          if (!st.isFile()) continue
          out.push({ name, rel: childRel, ext: extOf(name), size: st.size })
        } catch {
          /* skip */
        }
      }
      return { ok: true, attachments: out }
    } catch (error) {
      return errOf(error)
    }
  }

  /** 读取图片附件字节（白名单 + 大小上限 + 路径防护）。 */
  async readAttachment(vaultId: string, relPath: string): Promise<ToolResult<{ bytes: Buffer; mediaType: string; size: number }>> {
    const vault = this.vaultById(vaultId)
    if (!vault) return { ok: false, code: 'not_found', message: 'Vault 不存在' }
    try {
      const { abs, rel } = resolveReadPath(vault.root, relPath)
      const ext = extOf(rel).toLowerCase()
      if (!READABLE_IMAGE_EXT.includes(ext)) return { ok: false, code: 'unsupported_type', message: '不支持直接读取的附件类型：' + ext }
      assertReadableFile(abs, 20 * 1024 * 1024)
      const bytes = readFileSync(abs)
      const mediaType = ext === '.png' ? 'image/png' : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ext === '.webp' ? 'image/webp' : 'image/gif'
      return { ok: true, bytes, mediaType, size: bytes.length }
    } catch (error) {
      return errOf(error)
    }
  }

  /** 组装上下文包（多条目 + 字符预算）。 */
  async buildContextEntries(vaultId: string, items: {
    path: string
    heading?: string
    startLine?: number
    endLine?: number
    selectionText?: string
  }[], budgetChars: number): Promise<ToolResult<{ entries: ContextEntry[]; totalChars: number; budgetChars: number }>> {
    const vault = this.vaultById(vaultId)
    if (!vault) return { ok: false, code: 'not_found', message: 'Vault 不存在' }
    const budget = Math.max(1000, Math.min(budgetChars || this.config().maxContextChars, 200000))
    const entries: ContextEntry[] = []
    let used = 0
    for (const item of items) {
      const remaining = budget - used
      if (remaining <= 0) break
      if (item.selectionText) {
        const text = String(item.selectionText).slice(0, remaining)
        const truncated = String(item.selectionText).length > text.length
        used += text.length
        entries.push({
          vaultId: vault.id,
          vaultName: vault.name,
          relPath: String(item.path),
          kind: 'selection',
          heading: item.heading,
          startLine: item.startLine,
          endLine: item.endLine,
          selectionText: text,
          content: text,
          chars: text.length,
          truncated,
          citation: buildCitation({ vaultName: vault.name, relPath: String(item.path), heading: item.heading, startLine: item.startLine, endLine: item.endLine }),
          addedAt: Date.now(),
        })
        continue
      }
      const read = await this.readNote(vaultId, String(item.path), {
        heading: item.heading,
        startLine: item.startLine,
        endLine: item.endLine,
        maxChars: remaining,
      })
      if (!read.ok) continue
      used += read.chars
      entries.push({
        vaultId: vault.id,
        vaultName: vault.name,
        relPath: read.relPath,
        kind: item.heading || item.startLine !== undefined ? 'section' : 'full',
        heading: item.heading,
        startLine: read.startLine,
        endLine: read.endLine,
        content: read.text,
        chars: read.chars,
        truncated: read.truncated,
        citation: read.citation,
        addedAt: Date.now(),
      })
    }
    return { ok: true, entries, totalChars: used, budgetChars: budget }
  }

  // ── 受控写入 ──

  async write(vaultId: string, op: 'create' | 'append' | 'update', args: {
    path: string
    content?: string
    oldText?: string
    newText?: string
  }, exec: { agent?: unknown; callId?: unknown; signal?: AbortSignal }): Promise<WriteResult> {
    const vault = this.vaultById(vaultId)
    if (!vault) return { ok: false, code: 'not_found', message: 'Vault 不存在' }
    const cfg = this.config()
    const writeCtx = {
      root: vault.root,
      vaultName: vault.name,
      writeMode: cfg.writeMode,
      allowWrite: vault.allowWrite,
      backupEnabled: cfg.backupEnabled,
      maxFileBytes: cfg.maxFileBytes,
      approval: this.deps.approval as never,
      oplogPath: join(dshHome(), 'storages', 'obsidian-workbench', 'ops.jsonl'),
      exec: exec as never,
      onChanged: (relPath: string) => {
        void this.ensureIndex(vault)
          .then((active) => {
            if (active.index) void active.index.syncOne(relPath, join(vault.root, relPath), cfg.maxFileBytes)
          })
          .catch(() => {})
      },
    }
    if (op === 'create') return createNote(writeCtx, args.path, args.content ?? '')
    if (op === 'append') return appendNote(writeCtx, args.path, args.content ?? '')
    return updateNote(writeCtx, args.path, args.oldText ?? '', args.newText ?? '')
  }

  /** 全部索引状态（含激活 Vault 的走查状态）。 */
  async status(): Promise<{ vaults: { id: string; name: string; confirmed: boolean; allowWrite: boolean; stats: IndexStats | null }[]; writeMode: string }> {
    const cfg = this.config()
    return {
      vaults: cfg.vaults.map((v) => ({ id: v.id, name: v.name, confirmed: v.confirmed, allowWrite: v.allowWrite, stats: this.indexStatus(v.id) })),
      writeMode: cfg.writeMode,
    }
  }

  // ── Phase 2：Vault 连接 / 原始读取 / 手动保存 ──

  private lastSaveAt: number | null = null
  private lastAiEditAt: number | null = null

  /** 设置面板显示用：最近一次保存 / AI 修改时间与备份开关。 */
  opsInfo(): { lastSaveAt: number | null; lastAiEditAt: number | null; backupEnabled: boolean } {
    return { lastSaveAt: this.lastSaveAt, lastAiEditAt: this.lastAiEditAt, backupEnabled: this.config().backupEnabled }
  }

  /** 校验目录是否可作为 Vault（不持久化）：canonical 路径、目录存在、Markdown 文件数。 */
  async validateVault(inputPath: string): Promise<ToolResult<{ root: string; name: string; fileCount: number; hasObsidian: boolean }>> {
    const raw = String(inputPath || '').trim()
    if (!raw) return { ok: false, code: 'invalid_path', message: '路径为空' }
    try {
      const resolved = normalizeUnicode(resolve(raw))
      const stat = statSync(resolved)
      if (!stat.isDirectory()) return { ok: false, code: 'not_found', message: '不是目录：' + raw }
      const real = normalizeUnicode(realpathSync(resolved))
      let fileCount = 0
      for (const rel of walkMarkdownFiles(real, (rel) => isExcluded(rel, this.excludedDirs, this.config().excludePatterns))) fileCount += 1
      let hasObsidian = false
      try { hasObsidian = readdirSync(real).includes('.obsidian') } catch { /* ignore */ }
      return { ok: true, root: real, name: basename(real) || real, fileCount, hasObsidian }
    } catch (error) {
      return errOf(error)
    }
  }

  /** 原始读取（编辑用）：完整内容 + contentHash + mtime + 换行风格 + 大纲。 */
  async readNoteRaw(vaultId: string, relPath: string): Promise<ToolResult<{
    vaultId: string
    vaultName: string
    relPath: string
    title: string
    content: string
    contentHash: string
    mtime: number
    size: number
    eol: 'crlf' | 'lf'
    totalLines: number
    outline: { level: number; text: string; anchor: string; line: number }[]
    citation: string
  }>> {
    const vault = this.vaultById(vaultId)
    if (!vault) return { ok: false, code: 'not_found', message: 'Vault 不存在' }
    try {
      const { abs, rel } = resolveReadPath(vault.root, relPath)
      assertReadableFile(abs, this.config().maxFileBytes)
      const buf = readFileSync(abs)
      if (sniffBinary(buf)) return { ok: false, code: 'binary_file', message: '二进制文件不能作为笔记读取：' + rel }
      const content = buf.toString('utf8')
      const parsed = parseMarkdown(content)
      const title = parsed.headings.find((h) => h.level === 1)?.text
        ?? (parsed.frontmatter.title && parsed.frontmatter.title[0])
        ?? basename(rel).replace(/\.md$/i, '')
      return {
        ok: true,
        vaultId: vault.id,
        vaultName: vault.name,
        relPath: rel,
        title,
        content,
        contentHash: sha256(content),
        mtime: Math.floor(statSync(abs).mtimeMs),
        size: buf.length,
        eol: content.includes('\r\n') ? 'crlf' : 'lf',
        totalLines: parsed.lines.length,
        outline: parsed.headings.map((h) => ({ level: h.level, text: h.text, anchor: h.anchor, line: h.line })),
        citation: buildCitation({ vaultName: vault.name, relPath: rel }),
      }
    } catch (error) {
      return errOf(error)
    }
  }

  /** 轻量文件状态（外部修改轮询用）：mtime + 内容哈希。 */
  async fileState(vaultId: string, relPath: string): Promise<ToolResult<{ relPath: string; mtime: number; size: number; contentHash: string }>> {
    const vault = this.vaultById(vaultId)
    if (!vault) return { ok: false, code: 'not_found', message: 'Vault 不存在' }
    try {
      const { abs, rel } = resolveReadPath(vault.root, relPath)
      assertReadableFile(abs, this.config().maxFileBytes)
      const buf = readFileSync(abs)
      return {
        ok: true,
        relPath: rel,
        mtime: Math.floor(statSync(abs).mtimeMs),
        size: buf.length,
        contentHash: sha256(buf.toString('utf8')),
      }
    } catch (error) {
      return errOf(error)
    }
  }

  /**
   * 手动保存整篇笔记（Phase 2）。
   * 手动点击保存 = 显式用户行为（免审批提示）；仍要求 writeMode==='ask' 且该 Vault allowWrite。
   * expectedHash 不匹配 → 拒绝并返回冲突（当前内容 + 当前哈希），绝不静默覆盖。
   * 成功：备份（可选）→ 原子写 → oplog → 增量索引。
   */
  async saveNote(args: { vaultId: string; path: string; content: string; expectedHash: string }): Promise<ToolResult<{
    relPath: string
    contentHash: string
    mtime: number
    bytes: number
    backupPath?: string
  } & { currentHash?: string; currentContent?: string }>> {
    const vault = this.vaultById(args.vaultId)
    if (!vault) return { ok: false, code: 'not_found', message: 'Vault 不存在' }
    const cfg = this.config()
    if (cfg.writeMode === 'off' || !vault.allowWrite) {
      return { ok: false, code: 'write_disabled', message: '当前为只读模式：请先在设置中切换到 AI 辅助编辑模式并授权该 Vault 写入。' }
    }
    if (typeof args.content !== 'string') return { ok: false, code: 'invalid_path', message: 'content 必须是字符串。' }
    if (Buffer.byteLength(args.content, 'utf8') > cfg.maxFileBytes) {
      return { ok: false, code: 'too_large', message: '保存内容超过单文件大小上限，拒绝写入。' }
    }
    if (typeof args.expectedHash !== 'string' || !args.expectedHash) {
      return { ok: false, code: 'invalid_path', message: '缺少 expected_hash（上次读取的 contentHash），拒绝无冲突保护保存。' }
    }
    try {
      const { abs, rel } = resolveWritePath(vault.root, args.path)
      assertReadableFile(abs, cfg.maxFileBytes)
      const current = readFileSync(abs, 'utf8')
      const currentHash = sha256(current)
      if (currentHash !== args.expectedHash) {
        return {
          ok: false,
          code: 'conflict',
          message: '文件在编辑器加载后被外部修改：保存已拒绝，未覆盖任何内容。',
          relPath: rel,
          currentHash,
          currentContent: current.slice(0, 200000),
        } as never
      }
      let backupPath: string | undefined
      if (cfg.backupEnabled) {
        try {
          backupPath = abs + '.dshbak-' + Date.now()
          const { copyFileSync } = await import('node:fs')
          copyFileSync(abs, backupPath)
        } catch { backupPath = undefined }
      }
      const tmp = abs + '.tmp-' + process.pid + '-' + Math.random().toString(36).slice(2, 8)
      const { writeFileSync, renameSync } = await import('node:fs')
      writeFileSync(tmp, args.content, 'utf8')
      renameSync(tmp, abs)
      const oplogPath = join(dshHome(), 'storages', 'obsidian-workbench', 'ops.jsonl')
      try {
        mkdirSync(dirname(oplogPath), { recursive: true })
        appendFileSync(oplogPath, JSON.stringify({ ts: Date.now(), action: 'save', path: rel, hashBefore: currentHash, hashAfter: sha256(args.content), bytes: args.content.length, backupPath: backupPath ?? null }) + '\n', 'utf8')
      } catch { /* 日志失败不影响保存 */ }
      this.lastSaveAt = Date.now()
      const active = this.vaults.get(vault.id)
      if (active?.index) {
        void active.index.syncOne(rel, abs, cfg.maxFileBytes).catch(() => {})
      }
      return {
        ok: true,
        relPath: rel,
        contentHash: sha256(args.content),
        mtime: Math.floor(statSync(abs).mtimeMs),
        bytes: args.content.length,
        ...backupPath ? { backupPath } : {},
      }
    } catch (error) {
      return errOf(error)
    }
  }

  // ── Phase 3：Notion-AI 修改建议（只建建议，接受才写盘） ──

  private proposals = new Map<string, ProposalRecord>()

  private undoBySession = new Map<string, { vaultId: string; path: string; oldContent: string; oldHash: string; newHash: string; appliedAt: number }>()

  /** 创建修改建议（不写磁盘）。 */
  createProposal(input: {
    sessionId: string
    requestId?: string
    vaultId: string
    path: string
    selectionStart?: number
    selectionEnd?: number
    oldText: string
    newText: string
    reason: string
    expectedHash: string
  }): ToolResult<{ proposal: ProposalRecord }> {
    const vault = this.vaultById(input.vaultId)
    if (!vault) return { ok: false, code: 'not_found', message: 'Vault 不存在' }
    if (typeof input.oldText !== 'string' || input.oldText.length === 0) return { ok: false, code: 'invalid_path', message: 'old_text 不能为空。' }
    if (typeof input.newText !== 'string') return { ok: false, code: 'invalid_path', message: 'new_text 必须是字符串。' }
    try {
      const { rel } = resolveReadPath(vault.root, input.path)
      // 预检：建议创建阶段即核对 oldText 是否能在当前文件中匹配（含 UI 噪音容错），
      // 提前暴露选区与磁盘不一致的问题，避免用户点"接受"时才失败。
      try {
        const { abs } = resolveReadPath(vault.root, input.path)
        const current = readFileSync(abs, 'utf8')
        const candidates = [input.oldText, stripUiNoise(input.oldText)].filter((t, i, a) => a.indexOf(t) === i)
        if (!candidates.some((t) => current.includes(t))) {
          return {
            ok: false,
            code: 'no_match',
            message: '选区文字与当前文件不一致：' + firstDiffHint(current, input.oldText) + '（常见原因：选区混入 Obsidian 界面元素文字，如代码块右上角"复制"按钮；或存在行尾空格、全角/半角、换行差异。可重新选择或改用源码模式选择。）',
            relPath: rel,
          } as never
        }
      } catch {
        // 文件暂不可读等场景跳过预检，由 accept 阶段兜底校验
      }
      const requestId = typeof input.requestId === 'string' ? input.requestId.trim().slice(0, 256) : ''
      if (requestId && this.findProposalByRequest(requestId, input.sessionId)) {
        return { ok: false, code: 'duplicate_request', message: '这个 AI 请求已经生成过建议，拒绝重复创建。' }
      }
      const proposalId = 'prop-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8)
      const proposal: ProposalRecord = {
        proposalId,
        sessionId: input.sessionId,
        ...(requestId ? { requestId } : {}),
        vaultId: vault.id,
        path: rel,
        mode: 'replace',
        selectionStart: input.selectionStart,
        selectionEnd: input.selectionEnd,
        oldText: input.oldText,
        newText: input.newText,
        reason: input.reason || '修改建议',
        expectedHash: input.expectedHash || '',
        createdAt: Date.now(),
        status: 'pending' as const,
      }
      this.proposals.set(proposalId, proposal)
      this.log('proposal created: ' + rel + ' (' + proposalId + ')')
      return { ok: true, proposal }
    } catch (error) {
      return errOf(error)
    }
  }

  /** 为快速捕获创建 append/create Diff；这里只预览，接受前不写任何文件。 */
  createCaptureProposal(input: {
    sessionId: string
    requestId: string
    vaultId: string
    path: string
    content: string
    reason?: string
  }): ToolResult<{ proposal: ProposalRecord }> {
    const vault = this.vaultById(input.vaultId)
    if (!vault) return { ok: false, code: 'not_found', message: 'Vault 不存在' }
    const cfg = this.config()
    if (cfg.writeMode === 'off' || !vault.allowWrite) {
      return { ok: false, code: 'write_disabled', message: '当前为只读模式：请先开启 AI 辅助编辑并授权该 Vault 写入。' }
    }
    if (typeof input.content !== 'string' || !input.content.trim()) {
      return { ok: false, code: 'invalid_content', message: '快速捕获内容不能为空。' }
    }
    if (Buffer.byteLength(input.content, 'utf8') > cfg.maxFileBytes) {
      return { ok: false, code: 'too_large', message: '快速捕获内容超过单文件大小上限。' }
    }
    const requestId = typeof input.requestId === 'string' ? input.requestId.trim().slice(0, 256) : ''
    if (!requestId) return { ok: false, code: 'invalid_request_id', message: '快速捕获缺少 requestId。' }
    if (this.findProposalByRequest(requestId, input.sessionId)) {
      return { ok: false, code: 'duplicate_request', message: '这个快速捕获已经生成过预览。' }
    }
    try {
      const normalized = normalizeRelPath(input.path)
      const requestedPath = /\.md$/i.test(normalized) ? normalized : normalized + '.md'
      const { abs, rel } = resolveWritePath(vault.root, requestedPath)
      if (isExcluded(rel, this.excludedDirs, cfg.excludePatterns)) {
        return { ok: false, code: 'unauthorized', message: '目标位于排除目录或命中排除规则。' }
      }
      let mode: ProposalMode = 'create'
      let expectedHash = 'missing'
      if (existsSync(abs)) {
        assertReadableFile(abs, cfg.maxFileBytes)
        mode = 'append'
        expectedHash = sha256(readFileSync(abs, 'utf8'))
      }
      const proposalId = 'prop-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8)
      const proposal: ProposalRecord = {
        proposalId,
        sessionId: input.sessionId,
        requestId,
        vaultId: vault.id,
        path: rel,
        mode,
        oldText: '',
        newText: input.content,
        reason: input.reason?.trim().slice(0, 512) || '快速捕获',
        expectedHash,
        createdAt: Date.now(),
        status: 'pending',
      }
      this.proposals.set(proposalId, proposal)
      this.log('capture proposal created: ' + rel + ' (' + proposalId + ')')
      return { ok: true, proposal: { ...proposal } }
    } catch (error) {
      return errOf(error)
    }
  }

  listProposals(sessionId: string, path?: string, vaultId?: string): ProposalRecord[] {
    const out: ProposalRecord[] = []
    for (const p of this.proposals.values()) {
      if (p.sessionId !== sessionId) continue
      if (path && p.path !== path) continue
      if (vaultId && p.vaultId !== vaultId) continue
      if (p.status !== 'pending') continue
      out.push({ ...p })
    }
    return out.sort((a, b) => b.createdAt - a.createdAt)
  }

  findProposalByRequest(requestId: string, sessionId?: string): ProposalRecord | null {
    if (!requestId) return null
    const found = [...this.proposals.values()]
      .filter((proposal) => proposal.requestId === requestId
        && (!sessionId || proposal.sessionId === sessionId)
        && proposal.status === 'pending')
      .sort((a, b) => b.createdAt - a.createdAt)[0]
    return found ? { ...found } : null
  }

  private proposalOwnerMatches(proposal: ProposalRecord, owner?: ProposalOwner): boolean {
    if (!owner) return true
    if (owner.sessionId !== undefined && proposal.sessionId !== owner.sessionId) return false
    if (owner.requestId !== undefined && proposal.requestId !== owner.requestId) return false
    return true
  }

  /** 接受建议：再次校验 expectedHash（AI 生成期间文件被改 → 冲突拒绝），唯一匹配后经 saveNote 原子写盘。 */
  async acceptProposal(proposalId: string, owner?: ProposalOwner): Promise<ToolResult<{ applied: boolean; contentHash?: string; backupPath?: string }>> {
    const proposal = this.proposals.get(proposalId)
    if (!proposal || proposal.status !== 'pending') return { ok: false, code: 'not_found', message: '建议不存在或已处理。' }
    if (!this.proposalOwnerMatches(proposal, owner)) return { ok: false, code: 'unauthorized', message: '建议不属于当前请求或会话。' }
    const vault = this.vaultById(proposal.vaultId)
    if (!vault) return { ok: false, code: 'not_found', message: 'Vault 不存在' }
    try {
      let oldContent = ''
      let oldHash = ''
      let contentHash = ''
      let backupPath: string | undefined

      if (proposal.mode === 'create') {
        const cfg = this.config()
        if (cfg.writeMode === 'off' || !vault.allowWrite) {
          return { ok: false, code: 'write_disabled', message: '当前为只读模式：未创建任何文件。' }
        }
        const { abs, rel } = resolveWritePath(vault.root, proposal.path)
        if (existsSync(abs)) return { ok: false, code: 'conflict', message: '快速捕获目标已被其他程序创建：未覆盖任何内容。' }
        if (Buffer.byteLength(proposal.newText, 'utf8') > cfg.maxFileBytes) {
          return { ok: false, code: 'too_large', message: '快速捕获内容超过单文件大小上限。' }
        }
        mkdirSync(dirname(abs), { recursive: true })
        const rechecked = resolveWritePath(vault.root, rel)
        writeFileSync(rechecked.abs, proposal.newText, { encoding: 'utf8', flag: 'wx', mode: 0o600 })
        contentHash = sha256(proposal.newText)
        this.lastSaveAt = Date.now()
        const active = this.vaults.get(vault.id)
        if (active?.index) void active.index.syncOne(rel, rechecked.abs, cfg.maxFileBytes).catch(() => {})
      } else {
        const { abs, rel } = resolveReadPath(vault.root, proposal.path)
        const current = readFileSync(abs, 'utf8')
        const currentHash = sha256(current)
        if (proposal.expectedHash && currentHash !== proposal.expectedHash) {
          return {
            ok: false,
            code: 'conflict',
            message: '文件在建议生成期间被外部修改：已拒绝应用，未覆盖任何内容。',
            relPath: rel,
            currentHash,
            currentContent: current.slice(0, 200000),
          } as never
        }
        let next = ''
        let usedNoiseFallback = false
        if (proposal.mode === 'append') {
          const separator = current.length === 0 ? '' : current.endsWith('\n') ? '\n' : '\n\n'
          next = current + separator + proposal.newText
        } else {
          // 匹配：先精确匹配；失败时剥离 Obsidian 界面元素噪音后容错匹配。
          let matchText = proposal.oldText
          let first = current.indexOf(matchText)
          if (first < 0) {
            const stripped = stripUiNoise(matchText)
            if (stripped !== matchText) {
              const strippedFirst = current.indexOf(stripped)
              if (strippedFirst >= 0) {
                matchText = stripped
                first = strippedFirst
                usedNoiseFallback = true
              }
            }
          }
          if (first < 0) {
            return {
              ok: false,
              code: 'no_match',
              message: '原文片段在当前文件中不存在：' + firstDiffHint(current, proposal.oldText) + '（常见原因：选区混入 Obsidian 界面元素文字；或存在行尾空格、全角/半角、换行差异。可重新选择或改用源码模式选择。）',
              relPath: rel,
              currentHash,
            } as never
          }
          const second = current.indexOf(matchText, first + 1)
          if (second >= 0) return { ok: false, code: 'ambiguous_match', message: '原文片段出现多次，无法唯一定位。' }
          next = current.slice(0, first) + proposal.newText + current.slice(first + matchText.length)
        }
        const saved = await this.saveNote({ vaultId: vault.id, path: proposal.path, content: next, expectedHash: currentHash })
        if (!saved.ok) return saved
        oldContent = current
        oldHash = currentHash
        contentHash = saved.contentHash
        backupPath = saved.backupPath
        if (usedNoiseFallback) this.log('proposal accepted with UI-noise fallback: ' + rel + ' (' + proposalId + ')')
      }

      proposal.status = 'accepted'
      if (proposal.mode !== 'create') {
        this.undoBySession.set(proposal.sessionId, {
          vaultId: vault.id,
          path: proposal.path,
          oldContent,
          oldHash,
          newHash: contentHash,
          appliedAt: Date.now(),
        })
      }
      this.noteAiEdit(vault.id, proposal.path)
      const oplogPath = join(dshHome(), 'storages', 'obsidian-workbench', 'ops.jsonl')
      try {
        mkdirSync(dirname(oplogPath), { recursive: true })
        appendFileSync(oplogPath, JSON.stringify({ ts: Date.now(), action: 'ai-apply', path: proposal.path, proposalId, reason: proposal.reason }) + '\n', 'utf8')
      } catch { /* ignore */ }
      return { ok: true, applied: true, contentHash, ...(backupPath ? { backupPath } : {}) }
    } catch (error) {
      return errOf(error)
    }
  }

  rejectProposal(proposalId: string, owner?: ProposalOwner): ToolResult<{ rejected: boolean }> {
    const proposal = this.proposals.get(proposalId)
    if (!proposal) return { ok: false, code: 'not_found', message: '建议不存在。' }
    if (!this.proposalOwnerMatches(proposal, owner)) return { ok: false, code: 'unauthorized', message: '建议不属于当前请求或会话。' }
    if (proposal.status === 'pending') proposal.status = 'rejected'
    return { ok: true, rejected: true }
  }

  /** 撤销最近一次 AI 修改（一次；文件已被修改则拒绝撤销）。 */
  async undoLastAiEdit(sessionId: string): Promise<ToolResult<{ restored: boolean; contentHash?: string }>> {
    const undo = this.undoBySession.get(sessionId)
    if (!undo) return { ok: false, code: 'not_found', message: '没有可撤销的 AI 修改。' }
    const vault = this.vaultById(undo.vaultId)
    if (!vault) return { ok: false, code: 'not_found', message: 'Vault 不存在' }
    try {
      const { abs } = resolveReadPath(vault.root, undo.path)
      const current = readFileSync(abs, 'utf8')
      const currentHash = sha256(current)
      if (currentHash !== undo.newHash) {
        return { ok: false, code: 'conflict', message: '文件在 AI 修改之后又被改动：撤销已拒绝。', relPath: undo.path, currentHash } as never
      }
      const saved = await this.saveNote({ vaultId: vault.id, path: undo.path, content: undo.oldContent, expectedHash: undo.newHash })
      if (!saved.ok) return saved
      this.undoBySession.delete(sessionId)
      return { ok: true, restored: true, contentHash: saved.contentHash }
    } catch (error) {
      return errOf(error)
    }
  }

  undoState(sessionId: string): { available: boolean; path?: string; appliedAt?: number } {
    const undo = this.undoBySession.get(sessionId)
    return undo ? { available: true, path: undo.path, appliedAt: undo.appliedAt } : { available: false }
  }

  /** 记录一次 AI 修改（供设置面板与撤销展示）。 */
  noteAiEdit(vaultId: string, relPath: string): void {
    this.lastAiEditAt = Date.now()
    this.log('ai edit applied: ' + vaultId + '/' + relPath)
  }

  dispose(): void {
    this.closed = true
    for (const id of [...this.vaults.keys()]) {
      void this.closeVault(id)
    }
  }
}

// ── 工具函数 ──

function normalizeUnicode(p: string): string {
  return process.platform === 'darwin' ? p.normalize('NFC') : p
}

function extOf(name: string): string {
  const idx = name.lastIndexOf('.')
  return idx < 0 ? '' : name.slice(idx).toLowerCase()
}

function errOf(error: unknown): ToolErr {
  if (error instanceof PathError) return { ok: false, code: error.code, message: error.message }
  return { ok: false, code: 'read_error', message: String((error as Error)?.message ?? error) }
}

function watchRecursive(root: string, onChange: () => void): import('node:fs').FSWatcher {
  let timer: ReturnType<typeof setTimeout> | null = null
  const watcher = watch(root, { recursive: true }, () => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(onChange, 500)
  })
  return watcher
}

function* walkMarkdownFiles(root: string, isExcludedFn: (rel: string) => boolean): Generator<string> {
  const stack: string[] = ['']
  while (stack.length) {
    const rel = stack.pop() as string
    const abs = rel ? join(root, rel) : root
    let entries
    try {
      entries = readdirSync(abs, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      const childRel = rel ? rel + '/' + entry.name : entry.name
      if (isExcludedFn(childRel)) continue
      if (entry.isDirectory()) {
        stack.push(childRel)
      } else if (entry.isFile() && /\.md$/i.test(entry.name)) {
        yield childRel
      }
    }
  }
}

export { walkMarkdownFiles, normalizeUnicode, findHeadingLine }
