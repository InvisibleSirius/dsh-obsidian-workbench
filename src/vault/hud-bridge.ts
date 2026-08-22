/**
 * Local HUD bridge shared by the Harness web workbench and the optional
 * Obsidian desktop companion.
 *
 * Security model:
 * - external (Obsidian) requests require a random bearer token stored in a
 *   user-only file (`0600`);
 * - note paths remain data until the web route resolves them through
 *   VaultService, so this bridge never expands filesystem authority;
 * - context is short-lived and a question is sent only after an explicit
 *   user action in either HUD.
 */
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

export type HudBridgeOrigin = 'obsidian' | 'harness'
export type HudBridgeIntent = 'ask' | 'edit' | 'capture'
export type HudBridgeRequestStatus = 'queued' | 'preparing' | 'submitted' | 'streaming' | 'awaiting_approval' | 'complete' | 'error' | 'cancelled'
export type HudBridgeApprovalOutcome = 'allowed-once' | 'rejected' | 'cancelled' | 'unavailable'

export interface HudBridgeApprovalView {
  id: string
  toolName: string
  callId?: string
  reason?: string
  status: 'pending' | 'resolved'
  outcome?: HudBridgeApprovalOutcome
  createdAt: number
  updatedAt: number
}

export const HUD_EDIT_OPERATIONS = ['改写', '精简', '扩写', '学术化', '解释', '提取要点', '补充论证', '检查逻辑', '自定义'] as const
export type HudEditOperation = typeof HUD_EDIT_OPERATIONS[number]

export interface HudBridgeContext {
  deviceId: string
  source: 'obsidian' | 'workbench'
  vaultId?: string
  vaultName: string
  path: string
  title: string
  selectionText: string
  startLine: number
  endLine: number
  updatedAt: number
}

export interface HudBridgeRequestView {
  id: string
  origin: HudBridgeOrigin
  intent: HudBridgeIntent
  status: HudBridgeRequestStatus
  question: string
  operation?: HudEditOperation
  customInstruction?: string
  capturePath?: string
  context: HudBridgeContext | null
  createdAt: number
  updatedAt: number
  sessionId?: string
  partialText: string
  responseText: string
  approval?: HudBridgeApprovalView
  error?: string
}

interface HudBridgeRequest extends HudBridgeRequestView {
  baselineSeq: number
  targetTurn?: number
  stepPartials: Map<number, string>
  stepFinals: Map<number, string>
}

interface PendingHudApproval {
  requestId: string
  resolve: (outcome: HudBridgeApprovalOutcome) => void
  signal?: AbortSignal
  onAbort?: () => void
}

export interface HudBridgeClientStatus {
  sessionId: string
  running: boolean
  draftBusy: boolean
  updatedAt: number
}

export interface HudBridgeOptions {
  /** Override for isolated tests/development. Defaults to DSH_HOME or ~/.dsh. */
  dshRoot?: string
  /** Deterministic test token. Production should omit this. */
  token?: string
  now?: () => number
}

const CONTEXT_TTL_MS = 20_000
const CLIENT_TTL_MS = 8_000
const REQUEST_TTL_MS = 60 * 60 * 1000
const MAX_CONTEXT_SELECTION = 32_000
const MAX_QUESTION = 8_000
const MAX_REQUESTS = 50
const MAX_CUSTOM_INSTRUCTION = 8_000

function boundedText(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

function safeRelativePath(value: unknown): string {
  const path = boundedText(value, 4_096).replace(/\\/g, '/')
  if (!path || path.startsWith('/') || /^[A-Za-z]:\//.test(path) || path.includes('\0')) return ''
  const parts = path.split('/').filter((part) => part !== '' && part !== '.')
  if (!parts.length || parts.some((part) => part === '..')) return ''
  return parts.join('/')
}

function positiveLine(value: unknown, fallback = 1): number {
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isInteger(n) && n >= 1 ? n : fallback
}

function textFromAssistantContent(content: unknown): string {
  if (!Array.isArray(content)) return ''
  return content
    .flatMap((block) => block && typeof block === 'object'
      && (block as { type?: unknown }).type === 'text'
      && typeof (block as { text?: unknown }).text === 'string'
      ? [(block as { text: string }).text]
      : [])
    .join('')
}

function reasonText(reason: unknown): string {
  if (reason == null) return '会话未返回完成原因。'
  if (typeof reason === 'string') return reason.slice(0, 1_000)
  try {
    return JSON.stringify(reason).slice(0, 1_000)
  } catch {
    return String(reason).slice(0, 1_000)
  }
}

/** Validate and normalize untrusted context supplied by a companion client. */
export function normalizeHudBridgeContext(input: unknown, now = Date.now()): HudBridgeContext | null {
  if (!input || typeof input !== 'object') return null
  const raw = input as Record<string, unknown>
  const path = safeRelativePath(raw.path)
  const vaultName = boundedText(raw.vaultName, 512)
  if (!path || (!vaultName && !boundedText(raw.vaultId, 256))) return null
  const startLine = positiveLine(raw.startLine)
  const endLine = Math.max(startLine, positiveLine(raw.endLine, startLine))
  return {
    deviceId: boundedText(raw.deviceId, 256) || 'local-obsidian',
    source: raw.source === 'workbench' ? 'workbench' : 'obsidian',
    ...(boundedText(raw.vaultId, 256) ? { vaultId: boundedText(raw.vaultId, 256) } : {}),
    vaultName,
    path,
    title: boundedText(raw.title, 1_024) || path.split('/').at(-1)?.replace(/\.md$/i, '') || path,
    selectionText: typeof raw.selectionText === 'string' ? raw.selectionText.slice(0, MAX_CONTEXT_SELECTION) : '',
    startLine,
    endLine,
    updatedAt: now,
  }
}

/** In-memory request broker plus user-only pairing token management. */
export class HudBridgeService {
  readonly tokenPath: string
  private readonly token: string
  private readonly now: () => number
  private readonly contexts = new Map<string, HudBridgeContext>()
  private readonly requests = new Map<string, HudBridgeRequest>()
  private readonly pendingApprovals = new Map<string, PendingHudApproval>()
  private client: HudBridgeClientStatus | null = null

  constructor(options: HudBridgeOptions = {}) {
    this.now = options.now ?? (() => Date.now())
    const defaultRoot = process.env.DSH_HOME?.trim() || join(homedir(), '.dsh')
    const root = resolve(options.dshRoot ?? defaultRoot)
    const storage = join(root, 'storages', 'obsidian-workbench')
    this.tokenPath = join(storage, 'bridge-token')
    if (options.token) {
      this.token = options.token
      return
    }
    mkdirSync(storage, { recursive: true, mode: 0o700 })
    let token = ''
    try {
      token = readFileSync(this.tokenPath, 'utf8').trim()
    } catch {
      /* first run */
    }
    if (token.length < 32) {
      token = randomBytes(32).toString('hex')
      writeFileSync(this.tokenPath, token + '\n', { encoding: 'utf8', mode: 0o600 })
    }
    try { chmodSync(this.tokenPath, 0o600) } catch { /* best effort on non-POSIX hosts */ }
    this.token = token
  }

  authenticate(header: string | string[] | undefined): boolean {
    const value = Array.isArray(header) ? header[0] : header
    const supplied = typeof value === 'string' && value.startsWith('Bearer ') ? value.slice(7).trim() : ''
    if (!supplied) return false
    const expectedBytes = Buffer.from(this.token)
    const suppliedBytes = Buffer.from(supplied)
    return expectedBytes.length === suppliedBytes.length && timingSafeEqual(expectedBytes, suppliedBytes)
  }

  updateContext(input: unknown): { ok: true; context: HudBridgeContext } | { ok: false; message: string } {
    const context = normalizeHudBridgeContext(input, this.now())
    if (!context) return { ok: false, message: '上下文必须包含已授权 Vault 名称和相对笔记路径。' }
    this.contexts.set(context.deviceId, context)
    this.cleanup()
    return { ok: true, context }
  }

  latestContext(includeStale = true): { context: HudBridgeContext | null; fresh: boolean } {
    const context = [...this.contexts.values()].sort((a, b) => b.updatedAt - a.updatedAt)[0] ?? null
    if (!context) return { context: null, fresh: false }
    const fresh = this.now() - context.updatedAt <= CONTEXT_TTL_MS
    return { context: includeStale || fresh ? context : null, fresh }
  }

  createRequest(input: {
    question?: unknown
    context?: unknown
    intent?: unknown
    operation?: unknown
    customInstruction?: unknown
    capturePath?: unknown
  }, origin: HudBridgeOrigin): { ok: true; request: HudBridgeRequestView } | { ok: false; message: string } {
    const question = boundedText(input.question, MAX_QUESTION)
    if (!question) return { ok: false, message: '问题不能为空。' }
    const explicit = normalizeHudBridgeContext(input.context, this.now())
    const context = explicit ?? this.latestContext(false).context
    const intent: HudBridgeIntent = input.intent === 'edit' || input.intent === 'capture' ? input.intent : 'ask'
    const operation = HUD_EDIT_OPERATIONS.includes(input.operation as HudEditOperation)
      ? input.operation as HudEditOperation
      : undefined
    const customInstruction = boundedText(input.customInstruction, MAX_CUSTOM_INSTRUCTION)
    const capturePath = safeRelativePath(input.capturePath)
    if (intent === 'edit') {
      if (!context?.selectionText.trim()) return { ok: false, message: 'AI 编辑需要当前笔记中的非空选区。' }
      if (!operation) return { ok: false, message: '不支持的 AI 编辑操作。' }
    }
    if (intent === 'capture' && !capturePath) return { ok: false, message: '快速捕获需要 Vault 内的相对 Markdown 路径。' }
    const at = this.now()
    const request: HudBridgeRequest = {
      id: 'hud_' + randomBytes(12).toString('hex'),
      origin,
      intent,
      status: 'queued',
      question,
      ...(operation ? { operation } : {}),
      ...(customInstruction ? { customInstruction } : {}),
      ...(capturePath ? { capturePath } : {}),
      context,
      createdAt: at,
      updatedAt: at,
      partialText: '',
      responseText: '',
      baselineSeq: -1,
      stepPartials: new Map(),
      stepFinals: new Map(),
    }
    this.requests.set(request.id, request)
    this.cleanup()
    return { ok: true, request: this.view(request) }
  }

  nextPending(): HudBridgeRequestView | null {
    this.cleanup()
    const request = [...this.requests.values()]
      .filter((item) => item.status === 'queued')
      .sort((a, b) => a.createdAt - b.createdAt)[0]
    return request ? this.view(request) : null
  }

  reserve(requestId: string, sessionId: string, baselineSeq = -1): HudBridgeRequestView | null {
    const request = this.requests.get(requestId)
    if (!request || request.status !== 'queued' || !sessionId) return null
    const sessionBusy = [...this.requests.values()].some((item) =>
      item.id !== requestId
      && item.sessionId === sessionId
      && ['preparing', 'submitted', 'streaming', 'awaiting_approval'].includes(item.status))
    if (sessionBusy) return null
    request.status = 'preparing'
    request.sessionId = sessionId
    request.baselineSeq = baselineSeq
    request.updatedAt = this.now()
    return this.view(request)
  }

  markSubmitted(requestId: string): HudBridgeRequestView | null {
    const request = this.requests.get(requestId)
    if (!request || request.status !== 'preparing') return null
    request.status = 'submitted'
    request.updatedAt = this.now()
    return this.view(request)
  }

  markError(requestId: string, message: string): HudBridgeRequestView | null {
    const request = this.requests.get(requestId)
    if (!request || request.status === 'complete' || request.status === 'cancelled') return null
    request.status = 'error'
    request.error = message.slice(0, 2_000)
    request.updatedAt = this.now()
    return this.view(request)
  }

  /** Complete a non-model bridge action (currently quick-capture preview). */
  markComplete(requestId: string, responseText: string, sessionId?: string): HudBridgeRequestView | null {
    const request = this.requests.get(requestId)
    if (!request || ['cancelled', 'complete'].includes(request.status)) return null
    request.status = 'complete'
    request.responseText = responseText.slice(0, 8_000)
    request.partialText = request.responseText
    if (sessionId) request.sessionId = sessionId.slice(0, 256)
    request.updatedAt = this.now()
    return this.view(request)
  }

  cancel(requestId: string): HudBridgeRequestView | null {
    const request = this.requests.get(requestId)
    // Once the Harness client has claimed a request, cancelling only the bridge
    // would misleadingly leave the underlying model turn running.  Until the
    // host exposes a public abort action, cancellation is therefore limited to
    // genuinely queued (not yet submitted) work.
    if (!request || request.status !== 'queued') return null
    request.status = 'cancelled'
    request.updatedAt = this.now()
    return this.view(request)
  }

  request(requestId: string): HudBridgeRequestView | null {
    this.cleanup()
    const request = this.requests.get(requestId)
    return request ? this.view(request) : null
  }

  /**
   * Claim an approval only when it belongs to the live turn created by the
   * Obsidian companion. Harness-origin turns deliberately fall through to the
   * host's native approval surface.
   */
  beginApproval(input: {
    id: string
    sessionId: string
    toolName: string
    callId?: string
    reason?: string
    signal?: AbortSignal
  }): Promise<HudBridgeApprovalOutcome> | null {
    const id = boundedText(input.id, 256)
    const sessionId = boundedText(input.sessionId, 256)
    const toolName = boundedText(input.toolName, 512)
    if (!id || !sessionId || !toolName || this.pendingApprovals.has(id)) return null
    const request = [...this.requests.values()].find((item) =>
      item.origin === 'obsidian'
      && item.sessionId === sessionId
      && ['submitted', 'streaming'].includes(item.status))
    if (!request) return null

    const at = this.now()
    request.status = 'awaiting_approval'
    request.approval = {
      id,
      toolName,
      ...(boundedText(input.callId, 512) ? { callId: boundedText(input.callId, 512) } : {}),
      ...(boundedText(input.reason, 4_000) ? { reason: boundedText(input.reason, 4_000) } : {}),
      status: 'pending',
      createdAt: at,
      updatedAt: at,
    }
    request.updatedAt = at

    return new Promise<HudBridgeApprovalOutcome>((resolveApproval) => {
      const pending: PendingHudApproval = { requestId: request.id, resolve: resolveApproval, signal: input.signal }
      const onAbort = () => { this.settleApproval(id, 'cancelled') }
      pending.onAbort = onAbort
      this.pendingApprovals.set(id, pending)
      input.signal?.addEventListener('abort', onAbort, { once: true })
      if (input.signal?.aborted) onAbort()
    })
  }

  resolveApproval(input: {
    requestId: string
    approvalId: string
    outcome: 'allowed-once' | 'rejected'
  }): { ok: true; request: HudBridgeRequestView; outcome: 'allowed-once' | 'rejected' } | { ok: false; code: string; message: string } {
    const request = this.requests.get(input.requestId)
    if (!request || request.origin !== 'obsidian') {
      return { ok: false, code: 'not_found', message: 'Obsidian HUD 请求不存在或已过期。' }
    }
    if (!request.approval || request.approval.id !== input.approvalId) {
      return { ok: false, code: 'approval_mismatch', message: '审批请求与当前 HUD 任务不匹配。' }
    }
    if (request.approval.status !== 'pending' || !this.pendingApprovals.has(input.approvalId)) {
      return { ok: false, code: 'approval_resolved', message: '该审批已经处理或不再有效。' }
    }
    this.settleApproval(input.approvalId, input.outcome)
    return { ok: true, request: this.view(request), outcome: input.outcome }
  }

  touchClient(input: { sessionId?: unknown; running?: unknown; draftBusy?: unknown }): HudBridgeClientStatus | null {
    const sessionId = boundedText(input.sessionId, 256)
    if (!sessionId) return null
    this.client = {
      sessionId,
      running: input.running === true,
      draftBusy: input.draftBusy === true,
      updatedAt: this.now(),
    }
    return { ...this.client }
  }

  clientStatus(): { client: HudBridgeClientStatus | null; fresh: boolean } {
    if (!this.client) return { client: null, fresh: false }
    return { client: { ...this.client }, fresh: this.now() - this.client.updatedAt <= CLIENT_TTL_MS }
  }

  counts(): { queued: number; active: number } {
    this.cleanup()
    let queued = 0
    let active = 0
    for (const request of this.requests.values()) {
      if (request.status === 'queued') queued += 1
      if (request.status === 'preparing' || request.status === 'submitted' || request.status === 'streaming' || request.status === 'awaiting_approval') active += 1
    }
    return { queued, active }
  }

  /** Consume host session events and expose incremental answer text to both HUDs. */
  onSessionEvent(sessionId: string, event: any): void {
    if (!event || typeof event !== 'object' || typeof event.type !== 'string') return
    for (const request of this.requests.values()) {
      if (request.sessionId !== sessionId || !['submitted', 'streaming', 'awaiting_approval'].includes(request.status)) continue
      if (typeof event.seq === 'number' && event.seq <= request.baselineSeq) continue
      const turn = typeof event.data?.turn === 'number' ? event.data.turn : undefined
      if (event.type === 'turn/start' && request.targetTurn === undefined && turn !== undefined) {
        request.targetTurn = turn
        if (request.status !== 'awaiting_approval') request.status = 'streaming'
        request.updatedAt = this.now()
        continue
      }
      if (request.targetTurn === undefined || turn !== request.targetTurn) continue
      if (event.type === 'assistant/chunk') {
        const step = positiveLine(event.data?.step)
        const chunk = event.data?.chunk
        if (chunk?.type === 'text-delta' && typeof chunk.text === 'string') {
          request.stepPartials.set(step, (request.stepPartials.get(step) ?? '') + chunk.text)
          request.partialText = [...request.stepPartials.entries()]
            .sort((a, b) => a[0] - b[0]).map((entry) => entry[1]).filter(Boolean).join('\n\n')
          if (request.status !== 'awaiting_approval') request.status = 'streaming'
          request.updatedAt = this.now()
        }
        continue
      }
      if (event.type === 'assistant/message') {
        const step = positiveLine(event.data?.step)
        const text = textFromAssistantContent(event.data?.message?.content)
        if (text) request.stepFinals.set(step, text)
        request.responseText = [...request.stepFinals.entries()]
          .sort((a, b) => a[0] - b[0]).map((entry) => entry[1]).filter(Boolean).join('\n\n')
        request.partialText = request.responseText || request.partialText
        if (request.status !== 'awaiting_approval') request.status = 'streaming'
        request.updatedAt = this.now()
        continue
      }
      if (event.type === 'turn/end') {
        const finalText = request.responseText || request.partialText
        request.updatedAt = this.now()
        if (finalText) {
          request.responseText = finalText
          request.status = 'complete'
        } else {
          request.status = 'error'
          request.error = 'AI 回合结束但没有可显示的文本：' + reasonText(event.data?.reason)
        }
      }
    }
  }

  markSessionDisposed(sessionId: string): void {
    for (const request of this.requests.values()) {
      if (request.sessionId === sessionId && ['preparing', 'submitted', 'streaming', 'awaiting_approval'].includes(request.status)) {
        if (request.approval?.status === 'pending') this.settleApproval(request.approval.id, 'cancelled')
        this.markError(request.id, '承载 HUD 问答的 Harness 会话已关闭。')
      }
    }
  }

  dispose(): void {
    for (const id of [...this.pendingApprovals.keys()]) this.settleApproval(id, 'cancelled')
  }

  private settleApproval(id: string, outcome: HudBridgeApprovalOutcome): void {
    const pending = this.pendingApprovals.get(id)
    if (!pending || !this.pendingApprovals.delete(id)) return
    pending.signal?.removeEventListener('abort', pending.onAbort as () => void)
    const request = this.requests.get(pending.requestId)
    if (request?.approval?.id === id && request.approval.status === 'pending') {
      const at = this.now()
      request.approval = { ...request.approval, status: 'resolved', outcome, updatedAt: at }
      if (request.status === 'awaiting_approval') request.status = 'streaming'
      request.updatedAt = at
    }
    pending.resolve(outcome)
  }

  private cleanup(): void {
    const now = this.now()
    for (const [deviceId, context] of this.contexts) {
      if (now - context.updatedAt > REQUEST_TTL_MS) this.contexts.delete(deviceId)
    }
    for (const [id, request] of this.requests) {
      if (now - request.updatedAt > REQUEST_TTL_MS) this.requests.delete(id)
    }
    if (this.requests.size > MAX_REQUESTS) {
      const overflow = [...this.requests.values()].sort((a, b) => a.updatedAt - b.updatedAt).slice(0, this.requests.size - MAX_REQUESTS)
      for (const request of overflow) this.requests.delete(request.id)
    }
  }

  private view(request: HudBridgeRequest): HudBridgeRequestView {
    return {
      id: request.id,
      origin: request.origin,
      intent: request.intent,
      status: request.status,
      question: request.question,
      ...(request.operation ? { operation: request.operation } : {}),
      ...(request.customInstruction ? { customInstruction: request.customInstruction } : {}),
      ...(request.capturePath ? { capturePath: request.capturePath } : {}),
      context: request.context ? { ...request.context } : null,
      createdAt: request.createdAt,
      updatedAt: request.updatedAt,
      ...(request.sessionId ? { sessionId: request.sessionId } : {}),
      partialText: request.partialText,
      responseText: request.responseText,
      ...(request.approval ? { approval: { ...request.approval } } : {}),
      ...(request.error ? { error: request.error } : {}),
    }
  }
}
