/**
 * VaultService：插件核心编排层。
 * 职责：Vault 生命周期（授权/激活/切换）、索引（懒构建+增量+监听+重建）、
 * 只读访问（列表/读取/检索/大纲/反链/标签/元数据/最近/附件/上下文包）、
 * 受控写入委托 write.ts、会话上下文总线。
 */
import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, realpathSync, statSync, watch } from 'node:fs'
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
  sniffBinary,
} from './paths.js'
import { buildCitation } from '../shared/citations.js'
import type { ContextEntry } from './context-bus.js'
import { createNote, appendNote, updateNote } from './write.js'
import type { WriteResult } from './write.js'
import type { VaultEntry, WorkbenchConfig } from './config.js'
import { DEFAULT_EXCLUDED_DIRS } from './paths.js'

export type ToolOk<T> = { ok: true } & T
export type ToolErr = { ok: false; code: string; message: string }
export type ToolResult<T> = ToolOk<T> | ToolErr

export function vaultIdFor(root: string): string {
  return createHash('sha256').update(root).digest('hex').slice(0, 16)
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
