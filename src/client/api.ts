/**
 * Client API：同源 fetch 封装（/obsidian-workbench/*）。
 */
export interface VaultSummary {
  id: string
  name: string
  path: string
  confirmed: boolean
  allowWrite: boolean
  active: boolean
  indexing?: boolean
  stats: any
}

export interface WorkbenchState {
  activeVaultId: string
  writeMode: string
  maxContextChars: number
  backupEnabled: boolean
  lastSaveAt: number | null
  lastAiEditAt: number | null
  vaults: VaultSummary[]
}

export interface NoteRawData {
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
}

export interface SaveResult {
  ok: boolean
  code?: string
  message?: string
  relPath?: string
  contentHash?: string
  mtime?: number
  bytes?: number
  backupPath?: string
  currentHash?: string
  currentContent?: string
}

async function asJson(res: Response): Promise<unknown> {
  const text = await res.text()
  try {
    return JSON.parse(text)
  } catch {
    throw new Error('HTTP ' + res.status + '：非 JSON 响应')
  }
}

export async function apiGet(path: string): Promise<any> {
  const res = await fetch(path, { cache: 'no-store' })
  return asJson(res)
}

export async function apiPost(path: string, body: unknown): Promise<any> {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    cache: 'no-store',
    body: JSON.stringify(body ?? {}),
  })
  return asJson(res)
}

export function enc(params: Record<string, string>): string {
  const usp = new URLSearchParams()
  for (const key of Object.keys(params)) {
    if (params[key] !== undefined && params[key] !== null && params[key] !== '') usp.set(key, params[key])
  }
  const q = usp.toString()
  return q ? '?' + q : ''
}

/** 通过会话 Context Bus 发送隐藏的 AI 编辑上下文；不进入 composer 草稿。 */
export interface AiActionContextPayload {
  requestId: string
  visibleText: string
  operation: string
  vaultId: string
  path: string
  selectionText: string
  startLine: number
  expectedHash: string
  customInstruction?: string
  selectionStart?: number
  selectionEnd?: number
}

export async function queueAiAction(session: string, action: AiActionContextPayload): Promise<any> {
  return apiPost('/obsidian-workbench/context' + enc({ session }), {
    action: 'add_ai_action',
    vault_id: action.vaultId,
    ai_action: {
      request_id: action.requestId,
      visible_text: action.visibleText,
      operation: action.operation,
      vault_id: action.vaultId,
      path: action.path,
      selection_text: action.selectionText,
      start_line: action.startLine,
      expected_hash: action.expectedHash,
      custom_instruction: action.customInstruction,
      selection_start: action.selectionStart,
      selection_end: action.selectionEnd,
    },
  })
}

export async function cancelAiAction(session: string, requestId: string): Promise<any> {
  return apiPost('/obsidian-workbench/context' + enc({ session }), {
    action: 'cancel_ai_action',
    request_id: requestId,
  })
}

export interface HudBridgeContextView {
  deviceId: string
  source: 'obsidian' | 'workbench'
  vaultId?: string
  vaultName: string
  path: string
  title: string
  selectionText: string
  startLine: number
  endLine: number
  updatedAt?: number
}

export type HudBridgeRequestStatus = 'queued' | 'preparing' | 'submitted' | 'streaming' | 'complete' | 'error' | 'cancelled'
export type HudBridgeIntent = 'ask' | 'edit' | 'capture'
export type HudEditOperation = '改写' | '精简' | '扩写' | '学术化' | '解释' | '提取要点' | '补充论证' | '检查逻辑' | '自定义'

export interface HudBridgeRequestView {
  id: string
  origin: 'obsidian' | 'harness'
  intent: HudBridgeIntent
  status: HudBridgeRequestStatus
  question: string
  operation?: HudEditOperation
  customInstruction?: string
  capturePath?: string
  context: HudBridgeContextView | null
  createdAt: number
  updatedAt: number
  sessionId?: string
  partialText: string
  responseText: string
  error?: string
}

export interface HudBridgeStatusView {
  ok: boolean
  tokenPath?: string
  context?: HudBridgeContextView | null
  contextFresh?: boolean
  client?: { sessionId: string; running: boolean; draftBusy: boolean; updatedAt: number } | null
  clientFresh?: boolean
  queued?: number
  active?: number
}

export function hudBridgeStatus(): Promise<HudBridgeStatusView> {
  return apiGet('/obsidian-workbench/bridge/status')
}

export function createLocalHudRequest(input: {
  question: string
  context: HudBridgeContextView | null
  intent?: HudBridgeIntent
  operation?: HudEditOperation
  customInstruction?: string
  capturePath?: string
}): Promise<any> {
  return apiPost('/obsidian-workbench/bridge/local-ask', input)
}

export function createLocalHudAsk(question: string, context: HudBridgeContextView | null): Promise<any> {
  return createLocalHudRequest({ question, context, intent: 'ask' })
}

export function localHudResult(requestId: string): Promise<any> {
  return apiGet('/obsidian-workbench/bridge/local-result' + enc({ id: requestId }))
}

export function pendingHudRequest(): Promise<any> {
  return apiGet('/obsidian-workbench/bridge/pending')
}

export function claimHudRequest(requestId: string, sessionId: string): Promise<any> {
  return apiPost('/obsidian-workbench/bridge/claim', { request_id: requestId, session_id: sessionId })
}

export function markHudSubmitted(requestId: string, sessionId: string): Promise<any> {
  return apiPost('/obsidian-workbench/bridge/submitted', { request_id: requestId, session_id: sessionId })
}

export function touchHudClient(sessionId: string, running: boolean, draftBusy: boolean): Promise<any> {
  return apiPost('/obsidian-workbench/bridge/client', { session_id: sessionId, running, draft_busy: draftBusy })
}

export function cancelHudRequest(requestId: string): Promise<any> {
  return apiPost('/obsidian-workbench/bridge/cancel', { request_id: requestId })
}

export function applyLocalHudProposal(requestId: string, proposalId: string, action: 'accept' | 'reject'): Promise<any> {
  return apiPost('/obsidian-workbench/bridge/local-proposal', { request_id: requestId, proposal_id: proposalId, action })
}

export function noteUrl(vaultId: string, path: string, extra?: Record<string, string>): string {
  return '/obsidian-workbench/note' + enc({ vault: vaultId, path, ...(extra ?? {}) })
}

export function noteRawUrl(vaultId: string, path: string): string {
  return '/obsidian-workbench/note-raw' + enc({ vault: vaultId, path })
}

export function fileStateUrl(vaultId: string, path: string): string {
  return '/obsidian-workbench/file-state' + enc({ vault: vaultId, path })
}

export async function saveNote(vaultId: string, path: string, content: string, expectedHash: string): Promise<SaveResult> {
  try {
    const data = await apiPost('/obsidian-workbench/save', { vault_id: vaultId, path, content, expected_hash: expectedHash })
    return (data ?? { ok: false, code: 'server_error' }) as SaveResult
  } catch (error) {
    return { ok: false, code: 'server_error', message: String((error as Error)?.message ?? error) }
  }
}

export async function validateVaultPath(path: string): Promise<any> {
  return apiPost('/obsidian-workbench/vaults', { action: 'validate', path })
}

export async function pickFolder(): Promise<any> {
  return apiPost('/obsidian-workbench/pick-folder', {})
}

export function oplogUrl(limit: number): string {
  return '/obsidian-workbench/oplog' + enc({ limit: String(limit) })
}

export interface ProposalView {
  proposalId: string
  sessionId: string
  requestId?: string
  vaultId: string
  path: string
  mode: 'replace' | 'append' | 'create'
  selectionStart?: number
  selectionEnd?: number
  oldText: string
  newText: string
  reason: string
  expectedHash: string
  createdAt: number
  status: string
}

export function proposalsUrl(session: string, path?: string, vaultId?: string): string {
  return '/obsidian-workbench/proposals' + enc({ session, path: path ?? '', vault: vaultId ?? '' })
}

export async function acceptProposal(proposalId: string, session: string): Promise<any> {
  return apiPost('/obsidian-workbench/proposals' + enc({ session }), { action: 'accept', proposal_id: proposalId })
}

export async function rejectProposal(proposalId: string, session: string): Promise<any> {
  return apiPost('/obsidian-workbench/proposals' + enc({ session }), { action: 'reject', proposal_id: proposalId })
}

export function undoAiUrl(session: string): string {
  return '/obsidian-workbench/undo-ai' + enc({ session })
}

export async function undoLastAiEdit(session: string): Promise<any> {
  return apiPost(undoAiUrl(session), {})
}

export interface UndoState {
  available: boolean
  path?: string
  appliedAt?: number
}

export function attachmentUrl(vaultId: string, path: string): string {
  return '/obsidian-workbench/attachment' + enc({ vault: vaultId, path })
}

export async function fetchAttachment(vaultId: string, path: string): Promise<string | null> {
  try {
    const res = await fetch(attachmentUrl(vaultId, path), { cache: 'no-store' })
    if (!res.ok) return null
    const blob = await res.blob()
    return URL.createObjectURL(blob)
  } catch {
    return null
  }
}
