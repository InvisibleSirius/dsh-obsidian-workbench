/**
 * Client 面板 HTTP API：/obsidian-workbench/*（prefix 路由）。
 * 全部端点复用 VaultService 的授权与路径防护；只读为主，写入仅经由受控通道。
 */
import type { VaultService } from './service.js'
import type { AiRequestEnvelope, ContextBus } from './context-bus.js'
import { devInjectionEnabled } from './dev-inject.js'
import { PLUGIN_VERSION } from '../version.js'
import { normalizeRelPath, PathError } from './paths.js'
import { mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { homedir } from 'node:os'

interface WebScope {
  webServer: {
    register(route: { kind: 'exact' | 'prefix'; path: string; handler(req: unknown, res: unknown): void | Promise<void> }): () => void
  }
  effect(fn: () => () => void): void
}

type Req = {
  method?: string
  url?: string
  headers?: Record<string, string | string[] | undefined>
  on(event: string, cb: (chunk: unknown) => void): void
  destroy(): void
}

type Res = {
  writeHead(status: number, headers: Record<string, string>): void
  end(body: string | Buffer): void
}

function sendJson(res: Res, status: number, payload: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(payload))
}

function sendBuffer(res: Res, status: number, mediaType: string, bytes: Buffer): void {
  res.writeHead(status, { 'content-type': mediaType, 'cache-control': 'no-store', 'content-length': String(bytes.length) })
  res.end(bytes)
}

function readBody(req: Req, maxBytes: number): Promise<string> {
  return new Promise((resolveBody, rejectBody) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunkRaw: unknown) => {
      const chunk = chunkRaw as Buffer
      size += chunk.length
      if (size > maxBytes) {
        rejectBody(new Error('body too large'))
        try {
          req.destroy()
        } catch {
          /* ignore */
        }
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolveBody(Buffer.concat(chunks).toString('utf8')))
    req.on('error', rejectBody)
  })
}

export function registerWebRoutes(scope: WebScope, service: VaultService, bus: ContextBus): void {
  const route = (path: string, handler: (req: Req, res: Res, query: URLSearchParams) => void | Promise<void>): void => {
    scope.effect(() => scope.webServer.register({
      kind: 'prefix',
      path,
      handler: async (req: unknown, res: unknown) => {
        try {
          await handler(req as Req, res as Res, new URLSearchParams(((req as Req).url ?? '').split('?')[1] ?? ''))
        } catch (error) {
          sendJson(res as Res, 500, { ok: false, code: 'server_error', message: String((error as Error)?.message ?? error) })
        }
      },
    }))
  }

  const activeOr = (vaultId: string | null): ReturnType<VaultService['vaultById']> => {
    const vault = vaultId ? service.vaultById(vaultId) : null
    return vault ?? service.activeVault()
  }

  route('/obsidian-workbench/health', (_req, res) => {
    sendJson(res, 200, { ok: true, service: 'dsh-obsidian-workbench', version: PLUGIN_VERSION, pid: process.pid })
  })

  route('/obsidian-workbench/state', (_req, res) => {
    const cfg = service.config()
    const active = service.activeVault()
    const ops = service.opsInfo()
    sendJson(res, 200, {
      ok: true,
      activeVaultId: active?.id ?? '',
      writeMode: cfg.writeMode,
      maxContextChars: cfg.maxContextChars,
      maxFileBytes: cfg.maxFileBytes,
      backupEnabled: ops.backupEnabled,
      lastSaveAt: ops.lastSaveAt,
      lastAiEditAt: ops.lastAiEditAt,
      vaults: cfg.vaults.map((v) => ({
        id: v.id,
        name: v.name,
        path: v.path,
        confirmed: v.confirmed,
        allowWrite: v.allowWrite,
        active: active?.id === v.id,
        indexing: service.isIndexing(v.id),
        stats: service.indexStatus(v.id),
      })),
    })
  })

  route('/obsidian-workbench/discover', (_req, res) => {
    const candidates: { path: string; name: string }[] = []
    const seen = new Set<string>()
    const scan = (dir: string): void => {
      let entries
      try {
        entries = readdirSync(dir, { withFileTypes: true })
      } catch {
        return
      }
      for (const entry of entries) {
        if (!entry.isDirectory()) continue
        const abs = join(dir, entry.name)
        if (entry.name.startsWith('.')) continue
        const key = abs
        if (seen.has(key)) continue
        seen.add(key)
        try {
          if (readdirSync(abs).includes('.obsidian')) {
            candidates.push({ path: abs, name: entry.name })
          }
        } catch {
          /* skip */
        }
      }
    }
    try {
      scan(join(homedir(), 'Documents'))
      scan(join(homedir(), 'Library', 'Mobile Documents', 'iCloud~md~obsidian', 'Documents'))
      scan(join(homedir(), 'Desktop'))
    } catch {
      /* ignore */
    }
    sendJson(res, 200, { ok: true, candidates })
  })

  route('/obsidian-workbench/vaults', async (req, res) => {
    if (req.method !== 'POST') return sendJson(res, 405, { ok: false, code: 'method', message: '仅支持 POST' })
    try {
      const body = JSON.parse(await readBody(req, 64 * 1024)) as {
        action?: string
        path?: string
        name?: string
        confirm?: boolean
        id?: string
      }
      if (body.action === 'add') {
        const result = await service.addVault(body.path ?? '', body.name ?? '', body.confirm === true)
        return sendJson(res, result.ok ? 200 : 400, result)
      }
      if (body.action === 'remove') {
        const result = await service.removeVault(body.id ?? '')
        return sendJson(res, result.ok ? 200 : 400, result)
      }
      if (body.action === 'activate') {
        const result = await service.activateVault(body.id ?? '')
        return sendJson(res, result.ok ? 200 : 400, result)
      }
      if (body.action === 'validate') {
        const result = await service.validateVault(body.path ?? '')
        return sendJson(res, result.ok ? 200 : 400, result)
      }
      return sendJson(res, 400, { ok: false, code: 'invalid_action', message: '未知 action' })
    } catch (error) {
      return sendJson(res, 400, { ok: false, code: 'bad_request', message: String((error as Error)?.message ?? error) })
    }
  })

  route('/obsidian-workbench/index', async (req, res) => {
    if (req.method !== 'POST') return sendJson(res, 405, { ok: false, code: 'method', message: '仅支持 POST' })
    try {
      const body = JSON.parse(await readBody(req, 16 * 1024)) as { action?: string; vault_id?: string }
      const vault = activeOr(body.vault_id ?? null)
      if (!vault) return sendJson(res, 400, { ok: false, code: 'no_vault', message: '未配置任何 Vault。' })
      const result = await service.rebuild(vault.id)
      return sendJson(res, result.ok ? 200 : 400, result)
    } catch (error) {
      return sendJson(res, 400, { ok: false, code: 'bad_request', message: String((error as Error)?.message ?? error) })
    }
  })

  route('/obsidian-workbench/tree', async (_req, res, query) => {
    const vault = activeOr(query.get('vault') ?? null)
    if (!vault) return sendJson(res, 400, { ok: false, code: 'no_vault', message: '未配置任何 Vault。' })
    const result = await service.tree(vault.id, query.get('path') ?? '')
    return sendJson(res, result.ok ? 200 : 400, result)
  })

  // Phase 2：原始读取（编辑用）
  route('/obsidian-workbench/note-raw', async (_req, res, query) => {
    const vault = activeOr(query.get('vault') ?? null)
    if (!vault) return sendJson(res, 400, { ok: false, code: 'no_vault', message: '未配置任何 Vault。' })
    const result = await service.readNoteRaw(vault.id, query.get('path') ?? '')
    return sendJson(res, result.ok ? 200 : 400, result)
  })

  // Phase 2：轻量文件状态（外部修改轮询）
  route('/obsidian-workbench/file-state', async (_req, res, query) => {
    const vault = activeOr(query.get('vault') ?? null)
    if (!vault) return sendJson(res, 400, { ok: false, code: 'no_vault', message: '未配置任何 Vault。' })
    const result = await service.fileState(vault.id, query.get('path') ?? '')
    return sendJson(res, result.ok ? 200 : 400, result)
  })

  // Phase 2：手动保存整篇笔记（显式用户行为；expected_hash 冲突保护）
  route('/obsidian-workbench/save', async (req, res) => {
    if (req.method !== 'POST') return sendJson(res, 405, { ok: false, code: 'method', message: '仅支持 POST' })
    try {
      const body = JSON.parse(await readBody(req, 8 * 1024 * 1024)) as {
        vault_id?: string
        path?: string
        content?: string
        expected_hash?: string
      }
      const vault = activeOr(body.vault_id ?? null)
      if (!vault) return sendJson(res, 400, { ok: false, code: 'no_vault', message: '未配置任何 Vault。' })
      const result = await service.saveNote({
        vaultId: vault.id,
        path: body.path ?? '',
        content: body.content ?? '',
        expectedHash: body.expected_hash ?? '',
      })
      return sendJson(res, result.ok ? 200 : 409, result)
    } catch (error) {
      return sendJson(res, 400, { ok: false, code: 'bad_request', message: String((error as Error)?.message ?? error) })
    }
  })

  // Phase 3：AI 修改建议（只建建议，接受才写盘）
  route('/obsidian-workbench/proposals', async (req, res, query) => {
    const session = query.get('session') ?? ''
    if (req.method === 'GET') {
      const path = query.get('path') ?? undefined
      const vaultId = query.get('vault') ?? undefined
      return sendJson(res, 200, { ok: true, proposals: service.listProposals(session, path, vaultId) })
    }
    if (req.method === 'POST') {
      try {
        const body = JSON.parse(await readBody(req, 64 * 1024)) as { action?: string; proposal_id?: string }
        if (body.action === 'accept') {
          const result = await service.acceptProposal(body.proposal_id ?? '')
          return sendJson(res, result.ok ? 200 : 409, result)
        }
        if (body.action === 'reject') {
          const result = service.rejectProposal(body.proposal_id ?? '')
          return sendJson(res, result.ok ? 200 : 400, result)
        }
        return sendJson(res, 400, { ok: false, code: 'invalid_action', message: '未知 action' })
      } catch (error) {
        return sendJson(res, 400, { ok: false, code: 'bad_request', message: String((error as Error)?.message ?? error) })
      }
    }
    return sendJson(res, 405, { ok: false, code: 'method', message: '仅支持 GET/POST' })
  })

  // Phase 3：撤销最近一次 AI 修改（一次）
  route('/obsidian-workbench/undo-ai', async (req, res, query) => {
    const session = query.get('session') ?? ''
    if (req.method === 'GET') {
      return sendJson(res, 200, { ok: true, ...service.undoState(session) })
    }
    if (req.method === 'POST') {
      const result = await service.undoLastAiEdit(session)
      return sendJson(res, result.ok ? 200 : 409, result)
    }
    return sendJson(res, 405, { ok: false, code: 'method', message: '仅支持 GET/POST' })
  })

  // Gate 2：开发环境专用 Proposal 注入（不依赖真实模型）。
  // 仅在 devInjectionEnabled() 时响应（NODE_ENV 非 production 或显式测试开关）；
  // 不进入 tools 目录；注入只建建议不写盘，写盘仅发生在正常 accept 流程。
  route('/obsidian-workbench/dev/status', (_req, res) => {
    sendJson(res, 200, { ok: true, devInjection: devInjectionEnabled() })
  })

  route('/obsidian-workbench/dev/proposal-inject', async (req, res) => {
    if (!devInjectionEnabled()) {
      return sendJson(res, 404, { ok: false, code: 'disabled', message: '开发注入通道未启用。' })
    }
    if (req.method !== 'POST') return sendJson(res, 405, { ok: false, code: 'method', message: '仅支持 POST' })
    try {
      const body = JSON.parse(await readBody(req, 2 * 1024 * 1024)) as {
        session?: string
        vault_id?: string
        path?: string
        old_text?: string
        new_text?: string
        reason?: string
        expected_hash?: string
      }
      if (!body.session) return sendJson(res, 400, { ok: false, code: 'no_session', message: '缺少 session。' })
      const vault = activeOr(body.vault_id ?? null)
      if (!vault) return sendJson(res, 400, { ok: false, code: 'no_vault', message: '未配置任何 Vault。' })
      const result = service.createProposal({
        sessionId: body.session,
        vaultId: vault.id,
        path: body.path ?? '',
        oldText: body.old_text ?? '',
        newText: body.new_text ?? '',
        reason: body.reason ?? '注入测试',
        expectedHash: body.expected_hash ?? '',
      })
      return sendJson(res, result.ok ? 200 : 400, result)
    } catch (error) {
      return sendJson(res, 400, { ok: false, code: 'bad_request', message: String((error as Error)?.message ?? error) })
    }
  })

  // Phase 1：受控 macOS 文件夹选择对话框（仅用户点击按钮时触发，不后台扫描）
  route('/obsidian-workbench/pick-folder', async (req, res) => {
    if (req.method !== 'POST') return sendJson(res, 405, { ok: false, code: 'method', message: '仅支持 POST' })
    if (process.platform !== 'darwin') {
      return sendJson(res, 400, { ok: false, code: 'unsupported', message: '目录选择对话框当前仅支持 macOS。' })
    }
    const picked = spawnSync('osascript', ['-e', 'POSIX path of (choose folder with prompt "选择 Obsidian Vault 目录")'], {
      encoding: 'utf8',
      timeout: 300_000,
    })
    if (picked.status !== 0 || !picked.stdout.trim()) {
      return sendJson(res, 400, { ok: false, code: 'cancelled', message: '未选择目录。' })
    }
    const path = picked.stdout.trim()
    const result = await service.validateVault(path)
    return sendJson(res, result.ok ? 200 : 400, result)
  })

  // Phase 5：操作日志入口（只读 tail）
  route('/obsidian-workbench/oplog', async (_req, res, query) => {
    const limit = Math.min(Math.max(Number(query.get('limit') ?? '20'), 1), 200)
    const oplogPath = join(homedir(), '.dsh', 'storages', 'obsidian-workbench', 'ops.jsonl')
    try {
      const text = readFileSync(oplogPath, 'utf8')
      const lines = text.split('\n').filter((l) => l.trim())
      const tail = lines.slice(-limit).map((l) => {
        try { return JSON.parse(l) } catch { return { raw: l } }
      })
      return sendJson(res, 200, { ok: true, ops: tail, path: oplogPath })
    } catch {
      return sendJson(res, 200, { ok: true, ops: [], path: oplogPath })
    }
  })

  route('/obsidian-workbench/note', async (_req, res, query) => {
    const vault = activeOr(query.get('vault') ?? null)
    if (!vault) return sendJson(res, 400, { ok: false, code: 'no_vault', message: '未配置任何 Vault。' })
    const result = await service.readNote(vault.id, query.get('path') ?? '', {
      heading: query.get('heading') ?? undefined,
      startLine: query.get('startLine') ? Number(query.get('startLine')) : undefined,
      endLine: query.get('endLine') ? Number(query.get('endLine')) : undefined,
      maxChars: query.get('maxChars') ? Number(query.get('maxChars')) : undefined,
    })
    return sendJson(res, result.ok ? 200 : 400, result)
  })

  route('/obsidian-workbench/search', async (_req, res, query) => {
    const vault = activeOr(query.get('vault') ?? null)
    if (!vault) return sendJson(res, 400, { ok: false, code: 'no_vault', message: '未配置任何 Vault。' })
    const result = await service.search(vault.id, query.get('q') ?? '', Number(query.get('limit') ?? '0'))
    return sendJson(res, result.ok ? 200 : 400, result)
  })

  route('/obsidian-workbench/outline', async (_req, res, query) => {
    const vault = activeOr(query.get('vault') ?? null)
    if (!vault) return sendJson(res, 400, { ok: false, code: 'no_vault', message: '未配置任何 Vault。' })
    const result = await service.outline(vault.id, query.get('path') ?? '')
    return sendJson(res, result.ok ? 200 : 400, result)
  })

  route('/obsidian-workbench/backlinks', async (_req, res, query) => {
    const vault = activeOr(query.get('vault') ?? null)
    if (!vault) return sendJson(res, 400, { ok: false, code: 'no_vault', message: '未配置任何 Vault。' })
    const result = await service.backlinks(vault.id, query.get('path') ?? '')
    return sendJson(res, result.ok ? 200 : 400, result)
  })

  route('/obsidian-workbench/tags', async (_req, res, query) => {
    const vault = activeOr(query.get('vault') ?? null)
    if (!vault) return sendJson(res, 400, { ok: false, code: 'no_vault', message: '未配置任何 Vault。' })
    const result = await service.tags(vault.id)
    return sendJson(res, result.ok ? 200 : 400, result)
  })

  route('/obsidian-workbench/metadata', async (_req, res, query) => {
    const vault = activeOr(query.get('vault') ?? null)
    if (!vault) return sendJson(res, 400, { ok: false, code: 'no_vault', message: '未配置任何 Vault。' })
    const result = await service.metadata(vault.id, query.get('path') ?? '')
    return sendJson(res, result.ok ? 200 : 400, result)
  })

  route('/obsidian-workbench/recent', async (_req, res, query) => {
    const vault = activeOr(query.get('vault') ?? null)
    if (!vault) return sendJson(res, 400, { ok: false, code: 'no_vault', message: '未配置任何 Vault。' })
    const result = await service.recent(vault.id, Number(query.get('limit') ?? '20'))
    return sendJson(res, result.ok ? 200 : 400, result)
  })

  route('/obsidian-workbench/attachments', async (_req, res, query) => {
    const vault = activeOr(query.get('vault') ?? null)
    if (!vault) return sendJson(res, 400, { ok: false, code: 'no_vault', message: '未配置任何 Vault。' })
    const result = await service.attachments(vault.id, query.get('path') ?? '')
    return sendJson(res, result.ok ? 200 : 400, result)
  })

  route('/obsidian-workbench/attachment', async (_req, res, query) => {
    const vault = activeOr(query.get('vault') ?? null)
    if (!vault) return sendJson(res, 400, { ok: false, code: 'no_vault', message: '未配置任何 Vault。' })
    const result = await service.readAttachment(vault.id, query.get('path') ?? '')
    if (!result.ok) return sendJson(res, 400, result)
    return sendBuffer(res, 200, result.mediaType, result.bytes)
  })

  route('/obsidian-workbench/open-note', async (req, res, query) => {
    const vault = activeOr(query.get('vault') ?? null)
    if (!vault) return sendJson(res, 400, { ok: false, code: 'no_vault', message: '未配置任何 Vault。' })
    const result = await service.openNote(vault.id, query.get('path') ?? '', query.get('heading') ?? undefined)
    return sendJson(res, result.ok ? 200 : 400, result)
  })

  route('/obsidian-workbench/context', async (req, res, query) => {
    const session = String(query.get('session') ?? '')
    if (req.method === 'GET') {
      const entries = session ? bus.list(session) : []
      const total = entries.reduce((acc, e) => acc + e.chars, 0)
      return sendJson(res, 200, { ok: true, session, entries, totalChars: total, budgetChars: service.config().maxContextChars })
    }
    if (req.method === 'POST') {
      try {
        const body = JSON.parse(await readBody(req, 512 * 1024)) as {
          action?: 'add' | 'add_ai_action' | 'cancel_ai_action' | 'remove' | 'clear'
          request_id?: unknown
          vault_id?: string
          items?: { path: string; heading?: string; startLine?: number; endLine?: number; selectionText?: string }[]
          index?: number
          ai_action?: {
            request_id?: unknown
            visible_text?: unknown
            operation?: unknown
            vault_id?: unknown
            path?: unknown
            selection_text?: unknown
            start_line?: unknown
            expected_hash?: unknown
            custom_instruction?: unknown
            selection_start?: unknown
            selection_end?: unknown
          }
        }
        if (!session) return sendJson(res, 400, { ok: false, code: 'no_session', message: '缺少 session' })
        if (body.action === 'clear') {
          bus.clear(session)
          return sendJson(res, 200, { ok: true, entries: [], totalChars: 0 })
        }
        if (body.action === 'remove') {
          const entries = bus.remove(session, body.index ?? -1)
          return sendJson(res, 200, { ok: true, entries, totalChars: entries.reduce((acc, e) => acc + e.chars, 0) })
        }
        if (body.action === 'cancel_ai_action') {
          const requestId = typeof body.request_id === 'string' ? body.request_id : ''
          if (!requestId) return sendJson(res, 400, { ok: false, code: 'invalid_request_id', message: '缺少 request_id' })
          const cancelled = bus.cancelAiAction(session, requestId)
          const entries = bus.list(session)
          return sendJson(res, cancelled ? 200 : 404, { ok: cancelled, code: cancelled ? undefined : 'not_found', entries, totalChars: entries.reduce((acc, e) => acc + e.chars, 0) })
        }
        if (body.action === 'add_ai_action') {
          const request = body.ai_action
          if (!request || typeof request !== 'object') return sendJson(res, 400, { ok: false, code: 'invalid_ai_action', message: '缺少 AI 编辑上下文。' })
          const requestId = typeof request.request_id === 'string' ? request.request_id.trim() : ''
          const operation = typeof request.operation === 'string' ? request.operation.trim() : ''
          const allowedOperations = new Set(['改写', '精简', '扩写', '学术化', '解释', '提取要点', '补充论证', '检查逻辑', '自定义'])
          if (!allowedOperations.has(operation)) return sendJson(res, 400, { ok: false, code: 'invalid_operation', message: '不支持的 AI 操作。' })
          const path = typeof request.path === 'string' ? request.path.trim() : ''
          const selectionText = typeof request.selection_text === 'string' ? request.selection_text : ''
          const expectedHash = typeof request.expected_hash === 'string' ? request.expected_hash.trim() : ''
          const startLine = typeof request.start_line === 'number' ? request.start_line : Number(request.start_line)
          if (!requestId || !path || !selectionText.trim() || !expectedHash || !Number.isInteger(startLine) || startLine < 1) {
            return sendJson(res, 400, { ok: false, code: 'invalid_ai_action', message: 'AI 编辑上下文缺少有效的 request_id、path、选中文本、行号或 expected_hash。' })
          }
          const requestedVaultId = typeof request.vault_id === 'string' ? request.vault_id : body.vault_id ?? ''
          const vault = requestedVaultId ? service.vaultById(requestedVaultId) : service.activeVault()
          if (!vault) return sendJson(res, 400, { ok: false, code: 'no_vault', message: '指定 Vault 不存在或未配置任何 Vault。' })
          const built = await service.buildContextEntries(vault.id, [{ path, selectionText, startLine }], service.config().maxContextChars)
          if (!built.ok) return sendJson(res, 400, built)
          const entry = built.entries[0]
          if (!entry) return sendJson(res, 400, { ok: false, code: 'selection_unavailable', message: '无法建立选区上下文。' })
          const customInstruction = typeof request.custom_instruction === 'string' && request.custom_instruction.trim()
            ? request.custom_instruction.slice(0, 8000)
            : undefined
          const selectionStart = typeof request.selection_start === 'number' && Number.isInteger(request.selection_start) && request.selection_start >= 0
            ? request.selection_start
            : undefined
          const selectionEnd = typeof request.selection_end === 'number' && Number.isInteger(request.selection_end) && request.selection_end >= 0
            ? request.selection_end
            : undefined
          const action: AiRequestEnvelope = {
             requestId,
            visibleText: typeof request.visible_text === 'string' ? request.visible_text.slice(0, 4000) : operation,
            operation,
            vaultId: vault.id,
            path: entry.relPath,
            selectionText,
            startLine,
            expectedHash,
            customInstruction,
            selectionStart,
            selectionEnd,
            hiddenInstructions: '只为这次用户选区创建待审查的修改建议。仅调用 obsidian_propose_edit；不要调用 obsidian_save_note、obsidian_write 或任何直接写盘工具。使用 request_json 中的 vaultId、path、selectionText 与 expectedHash；old_text 必须逐字等于 selectionText，reason 使用 operation，改写结果放入 new_text。创建建议后停止，不要声称文件已经修改。',
            createdAt: Date.now(),
          }
          bus.setAiAction(session, action)
          const entries = bus.list(session)
          return sendJson(res, 200, { ok: true, entries, totalChars: entries.reduce((acc, e) => acc + e.chars, 0), budgetChars: service.config().maxContextChars })
        }
        if (body.action === 'add') {
          const vault = activeOr(body.vault_id ?? null)
          if (!vault) return sendJson(res, 400, { ok: false, code: 'no_vault', message: '未配置任何 Vault。' })
          const items = Array.isArray(body.items) && body.items.length ? body.items : []
          if (!items.length) return sendJson(res, 400, { ok: false, code: 'no_items', message: 'items 为空' })
          const built = await service.buildContextEntries(vault.id, items, service.config().maxContextChars)
          if (!built.ok) return sendJson(res, 400, built)
          for (const entry of built.entries) bus.add(session, entry)
          const entries = bus.list(session)
          return sendJson(res, 200, { ok: true, entries, totalChars: entries.reduce((acc, e) => acc + e.chars, 0), budgetChars: service.config().maxContextChars })
        }
        return sendJson(res, 400, { ok: false, code: 'invalid_action', message: '未知 action' })
      } catch (error) {
        return sendJson(res, 400, { ok: false, code: 'bad_request', message: String((error as Error)?.message ?? error) })
      }
    }
    return sendJson(res, 405, { ok: false, code: 'method', message: '仅支持 GET/POST' })
  })

  route('/obsidian-workbench/settings', async (req, res) => {
    if (req.method === 'GET') {
      const cfg = service.config()
      return sendJson(res, 200, {
        ok: true,
        writeMode: cfg.writeMode,
        maxContextChars: cfg.maxContextChars,
        maxFileBytes: cfg.maxFileBytes,
        backupEnabled: cfg.backupEnabled,
        watchEnabled: cfg.watchEnabled,
        excludeDirs: cfg.excludeDirs,
        excludePatterns: cfg.excludePatterns,
      })
    }
    if (req.method === 'POST') {
      try {
        const body = JSON.parse(await readBody(req, 64 * 1024)) as Record<string, unknown>
        const patch: Record<string, unknown> = {}
        if (typeof body.writeMode === 'string' && (body.writeMode === 'off' || body.writeMode === 'ask')) patch.writeMode = body.writeMode
        if (typeof body.maxContextChars === 'number') patch.maxContextChars = Math.min(Math.max(body.maxContextChars, 1000), 200000)
        if (typeof body.backupEnabled === 'boolean') patch.backupEnabled = body.backupEnabled
        if (typeof body.watchEnabled === 'boolean') patch.watchEnabled = body.watchEnabled
        const cfg = await service.saveConfig(patch as never)
        return sendJson(res, 200, { ok: true, writeMode: cfg.writeMode, maxContextChars: cfg.maxContextChars, backupEnabled: cfg.backupEnabled, watchEnabled: cfg.watchEnabled })
      } catch (error) {
        return sendJson(res, 400, { ok: false, code: 'bad_request', message: String((error as Error)?.message ?? error) })
      }
    }
    return sendJson(res, 405, { ok: false, code: 'method', message: '仅支持 GET/POST' })
  })

  route('/obsidian-workbench/vault-write', async (req, res) => {
    if (req.method !== 'POST') return sendJson(res, 405, { ok: false, code: 'method', message: '仅支持 POST' })
    try {
      const body = JSON.parse(await readBody(req, 64 * 1024)) as { vault_id?: string; allowWrite?: boolean; writeMode?: 'off' | 'ask' }
      // 开启编辑 → 全局 writeMode='ask'；关闭编辑 → 若再无任何 Vault 授权写入则回到 'off'
      const nextWriteMode = body.allowWrite === true
        ? 'ask'
        : service.config().vaults.some((v) => v.id !== body.vault_id && v.allowWrite) ? 'ask' : 'off'
      const result = await service.setWriteMode(body.vault_id ?? '', body.allowWrite === true, nextWriteMode)
      return sendJson(res, result.ok ? 200 : 400, result)
    } catch (error) {
      return sendJson(res, 400, { ok: false, code: 'bad_request', message: String((error as Error)?.message ?? error) })
    }
  })
}
