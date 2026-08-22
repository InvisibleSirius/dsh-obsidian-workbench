/**
 * Client 面板 HTTP API：/obsidian-workbench/*（prefix 路由）。
 * 全部端点复用 VaultService 的授权与路径防护；只读为主，写入仅经由受控通道。
 */
import type { VaultService } from './service.js'
import type { AiRequestEnvelope, ContextBus } from './context-bus.js'
import type { HudBridgeContext, HudBridgeRequestView, HudBridgeService } from './hud-bridge.js'
import { devInjectionEnabled } from './dev-inject.js'
import { PLUGIN_VERSION } from '../version.js'
import { normalizeRelPath, PathError } from './paths.js'
import { mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { basename, join } from 'node:path'
import { homedir } from 'node:os'

interface WebScope {
  webServer: {
    register(route: { kind: 'exact' | 'prefix'; path: string; handler(req: unknown, res: unknown): void | Promise<void> }): () => void
  }
  agents?: {
    get(id: string): { session?: { events?: Array<{ seq?: number }> } } | undefined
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

export function registerWebRoutes(scope: WebScope, service: VaultService, bus: ContextBus, bridge?: HudBridgeService): void {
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

  const bridgeAuthorized = (req: Req): boolean => {
    if (!bridge) return false
    const header = req.headers?.authorization ?? req.headers?.Authorization
    return bridge.authenticate(header)
  }

  const bridgeUnavailable = (res: Res): void => {
    sendJson(res, 503, { ok: false, code: 'bridge_unavailable', message: 'HUD 桥接服务未启用。' })
  }

  const bridgeVaultFor = (context: HudBridgeContext | null): ReturnType<VaultService['vaultById']> => {
    const cfg = service.config()
    if (!context) return service.activeVault()
    return (context.vaultId ? service.vaultById(context.vaultId) : null)
      ?? cfg.vaults.find((candidate) => candidate.name === context.vaultName)
      ?? cfg.vaults.find((candidate) => basename(candidate.root) === context.vaultName)
      ?? null
  }

  const bridgePayload = (request: HudBridgeRequestView): { ok: true; request: HudBridgeRequestView; proposal: ReturnType<VaultService['findProposalByRequest']> } => ({
    ok: true,
    request,
    proposal: service.findProposalByRequest(request.id, request.sessionId),
  })

  const completeCapturePreview = (request: HudBridgeRequestView): ReturnType<typeof bridgePayload> | { ok: false; code: string; message: string } => {
    if (!bridge) return { ok: false, code: 'bridge_unavailable', message: 'HUD 桥接服务未启用。' }
    const vault = bridgeVaultFor(request.context)
    if (!vault || !vault.confirmed) {
      bridge.markError(request.id, '快速捕获目标不属于 Harness 已授权的 Vault。')
      return { ok: false, code: 'vault_not_authorized', message: '快速捕获需要当前或活动的已授权 Vault。' }
    }
    const source = request.context
      ? `\n\n> 来源：[vault:${vault.name}/${request.context.path}:L${request.context.startLine}${request.context.endLine > request.context.startLine ? '-L' + request.context.endLine : ''}]`
      : ''
    const stamp = new Date().toISOString().replace('T', ' ').slice(0, 16)
    const content = `## ${stamp}\n\n${request.question}${source}\n`
    const sessionId = `hud-${request.origin}-${request.context?.deviceId || 'local'}`
    const created = service.createCaptureProposal({
      sessionId,
      requestId: request.id,
      vaultId: vault.id,
      path: request.capturePath || 'Inbox/AI 快速捕获.md',
      content,
    })
    if (!created.ok) {
      bridge.markError(request.id, created.message)
      return created
    }
    const completed = bridge.markComplete(request.id, '快速捕获 Diff 已生成；确认后才会写入。', sessionId)
    return completed ? bridgePayload(completed) : { ok: false, code: 'capture_state', message: '无法完成快速捕获预览。' }
  }

  const handleBridgeProposal = async (req: Req, res: Res, origin: 'obsidian' | 'harness'): Promise<void> => {
    if (!bridge) return bridgeUnavailable(res)
    if (req.method !== 'POST') return sendJson(res, 405, { ok: false, code: 'method', message: '仅支持 POST' })
    try {
      const body = JSON.parse(await readBody(req, 32 * 1024)) as { request_id?: unknown; proposal_id?: unknown; action?: unknown }
      const requestId = typeof body.request_id === 'string' ? body.request_id : ''
      const proposalId = typeof body.proposal_id === 'string' ? body.proposal_id : ''
      const request = bridge.request(requestId)
      if (!request || request.origin !== origin) {
        return sendJson(res, 404, { ok: false, code: 'not_found', message: 'HUD 请求不存在、已过期或来源不匹配。' })
      }
      const proposal = service.findProposalByRequest(request.id, request.sessionId)
      if (!proposal || proposal.proposalId !== proposalId) {
        return sendJson(res, 409, { ok: false, code: 'proposal_mismatch', message: 'Diff 建议与当前 HUD 请求不匹配。' })
      }
      const owner = { requestId: request.id, ...(request.sessionId ? { sessionId: request.sessionId } : {}) }
      if (body.action === 'accept') {
        const result = await service.acceptProposal(proposalId, owner)
        return sendJson(res, result.ok ? 200 : 409, result)
      }
      if (body.action === 'reject') {
        const result = service.rejectProposal(proposalId, owner)
        return sendJson(res, result.ok ? 200 : 409, result)
      }
      return sendJson(res, 400, { ok: false, code: 'invalid_action', message: '仅支持 accept/reject。' })
    } catch (error) {
      return sendJson(res, 400, { ok: false, code: 'bad_request', message: String((error as Error)?.message ?? error) })
    }
  }

  // HUD bridge internal status (same-origin Harness client only; never returns the token value).
  route('/obsidian-workbench/bridge/status', (_req, res) => {
    if (!bridge) return bridgeUnavailable(res)
    const context = bridge.latestContext(true)
    const client = bridge.clientStatus()
    sendJson(res, 200, {
      ok: true,
      tokenPath: bridge.tokenPath,
      context: context.context,
      contextFresh: context.fresh,
      client: client.client,
      clientFresh: client.fresh,
      ...bridge.counts(),
    })
  })

  // Authenticated Obsidian companion heartbeat/current-selection channel.
  route('/obsidian-workbench/bridge/external-context', async (req, res) => {
    if (!bridge) return bridgeUnavailable(res)
    if (!bridgeAuthorized(req)) return sendJson(res, 401, { ok: false, code: 'unauthorized', message: 'HUD 配对令牌无效。' })
    if (req.method !== 'POST') return sendJson(res, 405, { ok: false, code: 'method', message: '仅支持 POST' })
    try {
      const body = JSON.parse(await readBody(req, 96 * 1024))
      const result = bridge.updateContext(body)
      return sendJson(res, result.ok ? 200 : 400, result)
    } catch (error) {
      return sendJson(res, 400, { ok: false, code: 'bad_request', message: String((error as Error)?.message ?? error) })
    }
  })

  // Authenticated question creation and result polling for the Obsidian HUD.
  route('/obsidian-workbench/bridge/external-ask', async (req, res) => {
    if (!bridge) return bridgeUnavailable(res)
    if (!bridgeAuthorized(req)) return sendJson(res, 401, { ok: false, code: 'unauthorized', message: 'HUD 配对令牌无效。' })
    if (req.method !== 'POST') return sendJson(res, 405, { ok: false, code: 'method', message: '仅支持 POST' })
    try {
      const body = JSON.parse(await readBody(req, 128 * 1024)) as { question?: unknown; context?: unknown; intent?: unknown; operation?: unknown; customInstruction?: unknown; capturePath?: unknown }
      const result = bridge.createRequest(body, 'obsidian')
      if (result.ok && result.request.intent === 'capture') {
        const captured = completeCapturePreview(result.request)
        return sendJson(res, captured.ok ? 200 : 400, captured)
      }
      return sendJson(res, result.ok ? 200 : 400, result)
    } catch (error) {
      return sendJson(res, 400, { ok: false, code: 'bad_request', message: String((error as Error)?.message ?? error) })
    }
  })

  route('/obsidian-workbench/bridge/external-result', (req, res, query) => {
    if (!bridge) return bridgeUnavailable(res)
    if (!bridgeAuthorized(req)) return sendJson(res, 401, { ok: false, code: 'unauthorized', message: 'HUD 配对令牌无效。' })
    const request = bridge.request(query.get('id') ?? '')
    if (request && request.origin !== 'obsidian') return sendJson(res, 403, { ok: false, code: 'origin_mismatch', message: '请求不属于 Obsidian HUD。' })
    return sendJson(res, request ? 200 : 404, request ? bridgePayload(request) : { ok: false, code: 'not_found', message: 'HUD 请求不存在或已过期。' })
  })

  // Authenticated one-shot response to the exact approval currently owned by
  // this Obsidian HUD request. The bridge rejects stale IDs, cross-request
  // answers and repeated clicks before they reach the approval waterfall.
  route('/obsidian-workbench/bridge/external-approval', async (req, res) => {
    if (!bridge) return bridgeUnavailable(res)
    if (!bridgeAuthorized(req)) return sendJson(res, 401, { ok: false, code: 'unauthorized', message: 'HUD 配对令牌无效。' })
    if (req.method !== 'POST') return sendJson(res, 405, { ok: false, code: 'method', message: '仅支持 POST' })
    try {
      const body = JSON.parse(await readBody(req, 32 * 1024)) as { request_id?: unknown; approval_id?: unknown; action?: unknown }
      const requestId = typeof body.request_id === 'string' ? body.request_id : ''
      const approvalId = typeof body.approval_id === 'string' ? body.approval_id : ''
      const outcome = body.action === 'allow_once' ? 'allowed-once' : body.action === 'reject' ? 'rejected' : null
      if (!outcome) return sendJson(res, 400, { ok: false, code: 'invalid_action', message: '仅支持 allow_once/reject。' })
      const result = bridge.resolveApproval({ requestId, approvalId, outcome })
      const status = result.ok ? 200 : result.code === 'not_found' ? 404 : 409
      return sendJson(res, status, result)
    } catch (error) {
      return sendJson(res, 400, { ok: false, code: 'bad_request', message: String((error as Error)?.message ?? error) })
    }
  })

  // Same-origin Harness HUD creates a request through the same broker, so both
  // surfaces receive identical streaming/final status semantics.
  route('/obsidian-workbench/bridge/local-ask', async (req, res) => {
    if (!bridge) return bridgeUnavailable(res)
    if (req.method !== 'POST') return sendJson(res, 405, { ok: false, code: 'method', message: '仅支持 POST' })
    try {
      const body = JSON.parse(await readBody(req, 128 * 1024)) as { question?: unknown; context?: unknown; intent?: unknown; operation?: unknown; customInstruction?: unknown; capturePath?: unknown }
      const result = bridge.createRequest(body, 'harness')
      if (result.ok && result.request.intent === 'capture') {
        const captured = completeCapturePreview(result.request)
        return sendJson(res, captured.ok ? 200 : 400, captured)
      }
      return sendJson(res, result.ok ? 200 : 400, result)
    } catch (error) {
      return sendJson(res, 400, { ok: false, code: 'bad_request', message: String((error as Error)?.message ?? error) })
    }
  })

  route('/obsidian-workbench/bridge/local-result', (_req, res, query) => {
    if (!bridge) return bridgeUnavailable(res)
    const request = bridge.request(query.get('id') ?? '')
    if (request && request.origin !== 'harness') return sendJson(res, 403, { ok: false, code: 'origin_mismatch', message: '请求不属于 Harness HUD。' })
    return sendJson(res, request ? 200 : 404, request ? bridgePayload(request) : { ok: false, code: 'not_found', message: 'HUD 请求不存在或已过期。' })
  })

  route('/obsidian-workbench/bridge/external-proposal', async (req, res) => {
    if (!bridge) return bridgeUnavailable(res)
    if (!bridgeAuthorized(req)) return sendJson(res, 401, { ok: false, code: 'unauthorized', message: 'HUD 配对令牌无效。' })
    return handleBridgeProposal(req, res, 'obsidian')
  })

  route('/obsidian-workbench/bridge/local-proposal', async (req, res) => {
    return handleBridgeProposal(req, res, 'harness')
  })

  route('/obsidian-workbench/bridge/pending', (_req, res) => {
    if (!bridge) return bridgeUnavailable(res)
    return sendJson(res, 200, { ok: true, request: bridge.nextPending() })
  })

  route('/obsidian-workbench/bridge/client', async (req, res) => {
    if (!bridge) return bridgeUnavailable(res)
    if (req.method !== 'POST') return sendJson(res, 405, { ok: false, code: 'method', message: '仅支持 POST' })
    try {
      const body = JSON.parse(await readBody(req, 16 * 1024)) as { session_id?: unknown; running?: unknown; draft_busy?: unknown }
      const client = bridge.touchClient({ sessionId: body.session_id, running: body.running, draftBusy: body.draft_busy })
      return sendJson(res, client ? 200 : 400, client ? { ok: true, client } : { ok: false, code: 'no_session', message: '缺少活动会话。' })
    } catch (error) {
      return sendJson(res, 400, { ok: false, code: 'bad_request', message: String((error as Error)?.message ?? error) })
    }
  })

  // Claim is called only by the active session-scope InputButton. It resolves
  // the note through an already-authorized Vault before placing context on the
  // session ContextBus; an arbitrary companion path never becomes authority.
  route('/obsidian-workbench/bridge/claim', async (req, res) => {
    if (!bridge) return bridgeUnavailable(res)
    if (req.method !== 'POST') return sendJson(res, 405, { ok: false, code: 'method', message: '仅支持 POST' })
    let requestId = ''
    try {
      const body = JSON.parse(await readBody(req, 32 * 1024)) as { request_id?: unknown; session_id?: unknown }
      requestId = typeof body.request_id === 'string' ? body.request_id : ''
      const sessionId = typeof body.session_id === 'string' ? body.session_id : ''
      const agent = sessionId ? scope.agents?.get(sessionId) : undefined
      const events = agent?.session?.events
      const tail = events && events.length ? events[events.length - 1] : undefined
      const baselineSeq = typeof tail?.seq === 'number' ? tail.seq : -1
      const reserved = bridge.reserve(requestId, sessionId, baselineSeq)
      if (!reserved) return sendJson(res, 409, { ok: false, code: 'not_queued', message: 'HUD 请求已被其他会话领取或不存在。' })
      if (reserved.intent === 'capture') {
        bridge.markError(requestId, '快速捕获不应进入模型会话。')
        return sendJson(res, 409, { ok: false, code: 'invalid_intent_state', message: '快速捕获请求状态异常。' })
      }

      let addedEntries = 0
      let contextLabel = ''
      const context = reserved.context
      if (context) {
        const vault = bridgeVaultFor(context)
        if (!vault || !vault.confirmed) {
          bridge.markError(requestId, 'Obsidian 当前笔记不属于 Harness 已授权的 Vault。')
          return sendJson(res, 400, { ok: false, code: 'vault_not_authorized', message: '当前笔记的 Vault 尚未在工作台授权。' })
        }
        const item = context.selectionText.trim()
          ? { path: context.path, selectionText: context.selectionText, startLine: context.startLine }
          : { path: context.path }
        const built = await service.buildContextEntries(vault.id, [item], service.config().maxContextChars)
        if (!built.ok) {
          bridge.markError(requestId, built.message ?? '无法建立当前笔记上下文。')
          return sendJson(res, 400, built)
        }
        if (reserved.intent === 'edit') {
          if (!context.selectionText.trim() || !reserved.operation) {
            bridge.markError(requestId, 'AI 编辑缺少有效选区或操作。')
            return sendJson(res, 400, { ok: false, code: 'invalid_edit_context', message: 'AI 编辑需要有效选区和受支持的操作。' })
          }
          const raw = await service.readNoteRaw(vault.id, context.path)
          if (!raw.ok) {
            bridge.markError(requestId, raw.message)
            return sendJson(res, 400, raw)
          }
          for (const entry of built.entries) bus.add(sessionId, { ...entry, hidden: true, requestId })
          const action: AiRequestEnvelope = {
            requestId,
            visibleText: reserved.question,
            operation: reserved.operation,
            vaultId: vault.id,
            path: raw.relPath,
            selectionText: context.selectionText,
            startLine: context.startLine,
            expectedHash: raw.contentHash,
            ...(reserved.customInstruction ? { customInstruction: reserved.customInstruction } : {}),
            hiddenInstructions: '只为这次 HUD 选区创建待审查的修改建议。仅调用 obsidian_propose_edit；不要调用 obsidian_save_note、obsidian_write 或任何直接写盘工具。request_id 必须等于 request_json.requestId；使用 request_json 中的 vaultId、path、selectionText 与 expectedHash；old_text 必须逐字等于 selectionText，reason 使用 operation，改写结果放入 new_text。创建建议后停止，不要声称文件已经修改。',
            createdAt: Date.now(),
          }
          bus.setAiAction(sessionId, action)
        } else {
          for (const entry of built.entries) bus.add(sessionId, entry)
        }
        addedEntries = built.entries.length
        contextLabel = context.selectionText.trim() ? context.path + '（选区）' : context.path
      }
      return sendJson(res, 200, {
        ok: true,
        requestId,
        question: reserved.question,
        contextLabel,
        addedEntries,
      })
    } catch (error) {
      if (requestId) bridge.markError(requestId, String((error as Error)?.message ?? error))
      return sendJson(res, 400, { ok: false, code: 'bad_request', message: String((error as Error)?.message ?? error) })
    }
  })

  // The input state machine publishes setDraft on its next render.  The
  // session-scope client acknowledges that exact visible draft here before it
  // calls submit(), so the HUD never reports "sent" while the composer still
  // merely contains an unsent question.
  route('/obsidian-workbench/bridge/submitted', async (req, res) => {
    if (!bridge) return bridgeUnavailable(res)
    if (req.method !== 'POST') return sendJson(res, 405, { ok: false, code: 'method', message: '仅支持 POST' })
    try {
      const body = JSON.parse(await readBody(req, 16 * 1024)) as { request_id?: unknown; session_id?: unknown }
      const requestId = typeof body.request_id === 'string' ? body.request_id : ''
      const sessionId = typeof body.session_id === 'string' ? body.session_id : ''
      const current = bridge.request(requestId)
      if (!current || current.sessionId !== sessionId) {
        return sendJson(res, 409, { ok: false, code: 'session_mismatch', message: 'HUD 请求与活动会话不匹配。' })
      }
      const request = bridge.markSubmitted(requestId)
      return sendJson(res, request ? 200 : 409, request
        ? { ok: true, request }
        : { ok: false, code: 'not_preparing', message: 'HUD 请求未处于待提交状态。' })
    } catch (error) {
      return sendJson(res, 400, { ok: false, code: 'bad_request', message: String((error as Error)?.message ?? error) })
    }
  })

  route('/obsidian-workbench/bridge/cancel', async (req, res) => {
    if (!bridge) return bridgeUnavailable(res)
    if (req.method !== 'POST') return sendJson(res, 405, { ok: false, code: 'method', message: '仅支持 POST' })
    try {
      const body = JSON.parse(await readBody(req, 16 * 1024)) as { request_id?: unknown }
      const request = bridge.cancel(typeof body.request_id === 'string' ? body.request_id : '')
      return sendJson(res, request ? 200 : 404, request ? { ok: true, request } : { ok: false, code: 'not_found', message: '请求不存在或已经结束。' })
    } catch (error) {
      return sendJson(res, 400, { ok: false, code: 'bad_request', message: String((error as Error)?.message ?? error) })
    }
  })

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
    if (!session) return sendJson(res, 400, { ok: false, code: 'no_session', message: '缺少 proposal 所属会话。' })
    if (req.method === 'GET') {
      const path = query.get('path') ?? undefined
      const vaultId = query.get('vault') ?? undefined
      return sendJson(res, 200, { ok: true, proposals: service.listProposals(session, path, vaultId) })
    }
    if (req.method === 'POST') {
      try {
        const body = JSON.parse(await readBody(req, 64 * 1024)) as { action?: string; proposal_id?: string }
        if (body.action === 'accept') {
          const result = await service.acceptProposal(body.proposal_id ?? '', { sessionId: session })
          return sendJson(res, result.ok ? 200 : 409, result)
        }
        if (body.action === 'reject') {
          const result = service.rejectProposal(body.proposal_id ?? '', { sessionId: session })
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
            hiddenInstructions: '只为这次用户选区创建待审查的修改建议。仅调用 obsidian_propose_edit；不要调用 obsidian_save_note、obsidian_write 或任何直接写盘工具。使用 request_json 中的 requestId、vaultId、path、selectionText 与 expectedHash；request_id 必须等于 requestId，old_text 必须逐字等于 selectionText，reason 使用 operation，改写结果放入 new_text。创建建议后停止，不要声称文件已经修改。',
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
