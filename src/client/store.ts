/**
 * 工作台全局 store（root scope 抽屉与 session scope 组件共享）。
 * React.useSyncExternalStore 兼容：subscribe/getSnapshot。
 */
import { apiGet, apiPost } from './api.js'
import type { WorkbenchState } from './api.js'
import type { AiRequestEnvelope, AiRequestPhase, AiRequestStatus } from './ai-request.js'
import { createVaultConnector, type VaultConnectResult } from './vault/connector.js'
import { hydrateVaultPhase, type VaultPhaseState } from './vault/state.js'

export type { AiRequestEnvelope, AiRequestPhase, AiRequestStatus }

export type AiActionRequest = AiRequestEnvelope

export interface OpenNoteRef {
  vaultId: string
  vaultName: string
  relPath: string
  heading?: string
  startLine?: number
  endLine?: number
}

export interface ContextEntryView {
  vaultId: string
  vaultName: string
  relPath: string
  kind: string
  heading?: string
  startLine?: number
  endLine?: number
  chars: number
  truncated: boolean
  citation: string
  addedAt: number
  hidden?: boolean
  requestId?: string
}


export interface ContextAddItem {
  path: string
  heading?: string
  startLine?: number
  endLine?: number
  selectionText?: string
}

/**
 * 统一的“提问 + 上下文”命令（Gate 1 修复）：
 * 上下文与提问作为同一条命令单槽原子入队/出队（各一次 emit），
 * 取代此前 pendingAsk + pendingContextAdd 两个独立槽位，
 * 从根上消除“提问已填充但上下文尚未注入”的竞态。
 */
export interface AskWithContextRequest {
  question: string
  withSelection: boolean
  contextItems: ContextAddItem[]
  contextLabel: string
}

export interface WorkbenchSnapshot {
  state: WorkbenchState | null
  stateError: string
  leftOpen: boolean
  rightOpen: boolean
  leftWidth: number
  rightWidth: number
  /** Pointer drag state pauses layout transitions. */
  layoutDragging: boolean
  /** Notion-style floating AI HUD visibility/minimized state. */
  hudOpen: boolean
  hudMinimized: boolean
  openNote: OpenNoteRef | null
  readerStack: OpenNoteRef[]
  readerIndex: number
  /** 文档工作区模式：view（阅读）/ edit（编辑）/ split（分屏） */
  docMode: 'view' | 'edit' | 'split'
  /** Focus 模式：全屏悬浮文档画布 */
  focused: boolean
  /** 右侧辅助栏（Outline/Backlinks/Properties）是否展开 */
  asideOpen: boolean
  /** 辅助栏当前 Tab */
  asideTab: 'outline' | 'backlinks' | 'properties'
  contextEntries: ContextEntryView[]
  contextTotal: number
  contextBudget: number
  selectionText: string
  selectionLine: number
  pendingAskWithContext: AskWithContextRequest | null
  pendingAiAction: AiRequestEnvelope | null
  aiRequestStatus: AiRequestStatus | null
  activeSessionId: string
  /** Gate 1：每个 Vault 的连接状态机（disconnected/connecting/connected/indexing/error）。 */
  vaultPhases: Record<string, VaultPhaseState>
  version: number
}

const DEFAULT_STATE: WorkbenchState = { activeVaultId: '', writeMode: 'off', maxContextChars: 24000, backupEnabled: true, lastSaveAt: null, lastAiEditAt: null, vaults: [] }

const LS_LEFT_WIDTH = 'obw.leftWidth'
const LS_RIGHT_WIDTH = 'obw.rightWidth'
const LS_DOC_MODE = 'obw.docMode'

function storedWidth(key: string, min: number, max: number, fallback: number): number {
  try {
    const v = Number(localStorage.getItem(key))
    if (Number.isFinite(v) && v >= min && v <= max) return v
  } catch { /* 忽略 */ }
  return fallback
}
function storedLeftWidth(): number {
  return storedWidth(LS_LEFT_WIDTH, 280, 300, 300)
}
function storedRightWidth(): number {
  return storedWidth(LS_RIGHT_WIDTH, 560, 760, 560)
}
function storedDocMode(): 'view' | 'edit' | 'split' {
  try {
    const v = localStorage.getItem(LS_DOC_MODE)
    if (v === 'edit' || v === 'split') return v
  } catch { /* 忽略 */ }
  return 'view'
}

let snapshot: WorkbenchSnapshot = {
  state: null,
  stateError: '',
  leftOpen: false,
  rightOpen: false,
  leftWidth: storedLeftWidth(),
  rightWidth: storedRightWidth(),
  layoutDragging: false,
  hudOpen: false,
  hudMinimized: false,
  openNote: null,
  readerStack: [],
  readerIndex: -1,
  docMode: storedDocMode(),
  focused: false,
  asideOpen: false,
  asideTab: 'outline',
  contextEntries: [],
  contextTotal: 0,
  contextBudget: 24000,
  selectionText: '',
  selectionLine: 1,
  pendingAskWithContext: null,
  pendingAiAction: null,
  aiRequestStatus: null,
  activeSessionId: '',
  vaultPhases: {},
  version: 0,
}

const listeners = new Set<() => void>()

function emit(): void {
  snapshot = { ...snapshot, version: snapshot.version + 1 }
  for (const listener of listeners) listener()
}

export function getSnapshot(): WorkbenchSnapshot {
  return snapshot
}

/** 当前活动会话（InputButton 消费 pendingAskWithContext 时记录；Reader 用它轮询 AI 建议）。 */
export function setActiveSessionId(sessionId: string): void {
  if (!sessionId || snapshot.activeSessionId === sessionId) return
  snapshot = { ...snapshot, activeSessionId: sessionId }
  emit()
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

// ── 动作 ──

export async function refreshState(): Promise<void> {
  try {
    const data = await apiGet('/obsidian-workbench/state')
    if (data && data.ok) {
      const state = data as WorkbenchState
      const vaultPhases: Record<string, VaultPhaseState> = {}
      const now = Date.now()
      for (const vault of state.vaults ?? []) {
        vaultPhases[vault.id] = hydrateVaultPhase(snapshot.vaultPhases[vault.id], vault, now)
      }
      snapshot = { ...snapshot, state, stateError: '', vaultPhases }
      emit()
    } else {
      snapshot = { ...snapshot, stateError: (data && data.message) || '读取状态失败' }
      emit()
    }
  } catch (error) {
    snapshot = { ...snapshot, stateError: String((error as Error)?.message ?? error) }
    emit()
  }
}

export function toggleLeft(force?: boolean): void {
  snapshot = { ...snapshot, leftOpen: force !== undefined ? force : !snapshot.leftOpen }
  emit()
}

export function toggleRight(force?: boolean): void {
  const rightOpen = force !== undefined ? force : !snapshot.rightOpen
  snapshot = { ...snapshot, rightOpen, ...(rightOpen ? {} : { focused: false }) }
  emit()
}

export function toggleHud(force?: boolean): void {
  const hudOpen = force !== undefined ? force : !snapshot.hudOpen
  snapshot = { ...snapshot, hudOpen, ...(hudOpen ? {} : { hudMinimized: false }) }
  emit()
}

export function setHudMinimized(minimized: boolean): void {
  if (snapshot.hudMinimized === minimized && snapshot.hudOpen) return
  snapshot = { ...snapshot, hudOpen: true, hudMinimized: minimized }
  emit()
}

export function setLeftWidth(width: number): void {
  const w = Math.min(Math.max(width, 280), 300)
  snapshot = { ...snapshot, leftWidth: w }
  try { localStorage.setItem(LS_LEFT_WIDTH, String(w)) } catch { /* 忽略 */ }
  emit()
}

export function setRightWidth(width: number): void {
  const w = Math.min(Math.max(width, 560), 960)
  snapshot = { ...snapshot, rightWidth: w }
  try { localStorage.setItem(LS_RIGHT_WIDTH, String(w)) } catch { /* 忽略 */ }
  emit()
}

/** Pause dock transitions while a panel edge follows the pointer. */
export function setLayoutDragging(dragging: boolean): void {
  if (snapshot.layoutDragging === dragging) return
  snapshot = { ...snapshot, layoutDragging: dragging }
  emit()
}

/** 设置文档工作区模式（阅读/编辑/分屏），记忆最后模式。 */
export function setDocMode(mode: 'view' | 'edit' | 'split'): void {
  if (snapshot.docMode === mode) return
  snapshot = { ...snapshot, docMode: mode }
  try { localStorage.setItem(LS_DOC_MODE, mode) } catch { /* 忽略 */ }
  emit()
}

/** Focus 模式开关（直接强制到 focused）。 */
export function setFocused(focused: boolean): void {
  if (snapshot.focused === focused) return
  snapshot = { ...snapshot, focused }
  emit()
}

/** 切换右侧辅助栏（Outline/Backlinks/Properties）展开状态。 */
export function toggleAside(force?: boolean): void {
  snapshot = { ...snapshot, asideOpen: force !== undefined ? force : !snapshot.asideOpen }
  emit()
}

export function setAsideTab(tab: 'outline' | 'backlinks' | 'properties'): void {
  if (snapshot.asideTab === tab) return
  snapshot = { ...snapshot, asideTab: tab, asideOpen: true }
  emit()
}

/** 比较两篇笔记：整篇入上下文 + 比较提问（更多菜单使用）。 */
export function enqueueCompare(previous: OpenNoteRef, current: OpenNoteRef): void {
  queueAskWithContext({
    question: '请比较这两篇笔记（已加入上下文，见上方 chips）：「' + previous.vaultName + '/' + previous.relPath + '」与「' + current.vaultName + '/' + current.relPath + '」。请指出：1) 各自的核心内容与结论；2) 相同点；3) 不同点或矛盾之处；4) 可能的关联。回答引用必须使用 [vault:...] 格式。',
    withSelection: false,
    contextItems: [
      { path: previous.relPath },
      { path: current.relPath },
    ],
    contextLabel: previous.relPath + ' ↔ ' + current.relPath,
  })
}

export function setSelectionText(text: string, line?: number): void {
  snapshot = {
    ...snapshot,
    selectionText: text,
    selectionLine: text && typeof line === 'number' && Number.isInteger(line) && line >= 1 ? line : (text ? snapshot.selectionLine : 1),
  }
  emit()
}

/**
 * root scope 组件发起“提问 + 加入上下文”命令：单槽原子更新（一次 emit），
 * 由 session scope 组件（InputButton）整条消费：先注入上下文，成功后再填提问。
 */
export function queueAskWithContext(req: AskWithContextRequest): void {
  snapshot = { ...snapshot, pendingAskWithContext: req }
  emit()
}

export function takeAskWithContext(): AskWithContextRequest | null {
  const req = snapshot.pendingAskWithContext
  if (req) {
    snapshot = { ...snapshot, pendingAskWithContext: null }
    emit()
  }
  return req
}

/** root scope 组件请求“AI 编辑操作”：只入队结构化信封，不把技术字段写入 composer。 */
export function setPendingAiAction(action: AiRequestEnvelope): void {
  snapshot = {
    ...snapshot,
    pendingAiAction: action,
    aiRequestStatus: { envelope: action, phase: 'queued' },
  }
  emit()
}

export function takePendingAiAction(): AiRequestEnvelope | null {
  const action = snapshot.pendingAiAction
  if (action) {
    snapshot = {
      ...snapshot,
      pendingAiAction: null,
      aiRequestStatus: { envelope: action, phase: 'prepared' },
    }
    emit()
  }
  return action
}

export function setAiRequestPhase(phase: AiRequestPhase): void {
  if (!snapshot.aiRequestStatus) return
  snapshot = { ...snapshot, aiRequestStatus: { ...snapshot.aiRequestStatus, phase } }
  emit()
}

export function clearAiRequestStatus(): void {
  if (!snapshot.aiRequestStatus && !snapshot.pendingAiAction) return
  snapshot = { ...snapshot, pendingAiAction: null, aiRequestStatus: null }
  emit()
}

/** Gate 1：切换/连接 Vault。pending（connecting/indexing）时拒绝重复点击。 */
export function activateVault(id: string): VaultConnectResult {
  return vaultConnector.connect(id)
}

/**
 * Gate 1：Vault 连接编排器（真实 API + 真实时钟）。
 * activate 成功 → 进入 indexing 并轮询 /state，直到 stats 可见且后端不再索引中。
 * onState：写入 vaultPhases 快照；收敛到 connected/error 后同步一次完整状态。
 */
const vaultConnector = createVaultConnector({
  api: {
    async activate(id: string): Promise<{ ok: boolean; message?: string }> {
      try {
        const data = await apiPost('/obsidian-workbench/vaults', { action: 'activate', id })
        return { ok: !!(data && data.ok), message: (data && data.message) || '' }
      } catch (error) {
        return { ok: false, message: String((error as Error)?.message ?? error) }
      }
    },
    async fetchIndex(id: string) {
      const data = await apiGet('/obsidian-workbench/state')
      const vault = data && data.ok && Array.isArray(data.vaults) ? data.vaults.find((v: any) => v.id === id) : null
      const stats = vault?.stats ?? null
      return {
        files: stats?.files,
        headings: stats?.headings,
        lastIndexAt: stats?.lastSyncAt,
        indexing: !!vault?.indexing,
        // stats 已出现且后端不再 indexing 即表示一次扫描完成；空 Vault 的 files=0
        // 也是合法完成态，不能继续轮询到超时。
        ready: !!stats && !vault?.indexing,
      }
    },
  },
  onState(vaultId: string, phase: VaultPhaseState): void {
    setVaultPhase(vaultId, phase)
    // 收敛到终态后同步一次完整状态（activeVaultId / vaults[].stats 等）
    if (phase.phase === 'connected' || phase.phase === 'error') void refreshState()
  },
})

/** Gate 1：写入某个 Vault 的连接状态机快照。 */
export function setVaultPhase(vaultId: string, phase: VaultPhaseState): void {
  snapshot = { ...snapshot, vaultPhases: { ...snapshot.vaultPhases, [vaultId]: phase } }
  emit()
}

/** Gate 1：重试（error → connecting）。重复点击由连接器 busy 保护。 */
export function retryVault(id: string): VaultConnectResult {
  return vaultConnector.connect(id)
}

/** Gate 1：重置状态机（例如断开 Vault 后）。 */
export function clearVaultPhase(vaultId: string): void {
  if (!snapshot.vaultPhases[vaultId]) return
  snapshot = { ...snapshot, vaultPhases: { ...snapshot.vaultPhases, [vaultId]: { phase: 'disconnected' } } }
  emit()
}

/** 打开笔记（推进 reader 历史栈）。 */
export function openNoteInReader(ref: OpenNoteRef): void {
  const stack = snapshot.readerStack
  const next = stack.slice(0, snapshot.readerIndex + 1)
  next.push(ref)
  snapshot = { ...snapshot, readerStack: next, readerIndex: next.length - 1, openNote: ref, rightOpen: true }
  emit()
  void apiGet('/obsidian-workbench/open-note' + enc({ vault: ref.vaultId, path: ref.relPath, heading: ref.heading ?? '' })).catch(() => {})
}

export function readerBack(): void {
  if (snapshot.readerIndex <= 0) return
  const index = snapshot.readerIndex - 1
  snapshot = { ...snapshot, readerIndex: index, openNote: snapshot.readerStack[index] }
  emit()
}

export function readerForward(): void {
  if (snapshot.readerIndex >= snapshot.readerStack.length - 1) return
  const index = snapshot.readerIndex + 1
  snapshot = { ...snapshot, readerIndex: index, openNote: snapshot.readerStack[index] }
  emit()
}

/** 定位到 heading / 行（来自引用卡片点击）。 */
export function openNoteAt(vaultId: string, vaultName: string, relPath: string, heading?: string, startLine?: number, endLine?: number): void {
  openNoteInReader({ vaultId, vaultName, relPath, heading, startLine, endLine })
}

/** 比较当前笔记与阅读历史中的上一篇（Gate 5）：两篇全文入上下文 + 比较提问草稿。 */
export function compareWithPrevious(): { ok: boolean; message?: string } {
  const stack = snapshot.readerStack
  if (stack.length < 2 || snapshot.readerIndex <= 0) {
    return { ok: false, message: '需要先打开至少两篇笔记（可用 ← 回到上一篇）。' }
  }
  const current = stack[snapshot.readerIndex]
  const previous = stack[snapshot.readerIndex - 1]
  queueAskWithContext({
    question: '请比较这两篇笔记（已加入上下文，见上方 chips）：「' + (previous.vaultName + '/' + previous.relPath) + '」与「' + (current.vaultName + '/' + current.relPath) + '」。请指出：1) 各自的核心内容与结论；2) 相同点；3) 不同点或矛盾之处；4) 可能的关联。回答引用必须使用 [vault:...] 格式。',
    withSelection: false,
    contextItems: [
      { path: previous.relPath },
      { path: current.relPath },
    ],
    contextLabel: previous.relPath + ' ↔ ' + current.relPath,
  })
  return { ok: true }
}

// ── 上下文 chips ──

export async function refreshContext(sessionId: string): Promise<void> {
  if (!sessionId) return
  try {
    const data = await apiGet('/obsidian-workbench/context' + enc({ session: sessionId }))
    if (data && data.ok) {
      snapshot = {
        ...snapshot,
        contextEntries: Array.isArray(data.entries) ? data.entries : [],
        contextTotal: data.totalChars ?? 0,
        contextBudget: data.budgetChars ?? snapshot.contextBudget,
      }
      emit()
    }
  } catch {
    /* 静默 */
  }
}

export async function addContext(sessionId: string, items: ContextAddItem[], vaultId?: string): Promise<{ ok: boolean; message?: string }> {
  try {
    const data = await apiPost('/obsidian-workbench/context' + enc({ session: sessionId }), { action: 'add', vault_id: vaultId, items })
    if (data && data.ok) {
      snapshot = {
        ...snapshot,
        contextEntries: Array.isArray(data.entries) ? data.entries : [],
        contextTotal: data.totalChars ?? 0,
        contextBudget: data.budgetChars ?? snapshot.contextBudget,
      }
      emit()
      return { ok: true }
    }
    return { ok: false, message: (data && data.message) || '加入上下文失败' }
  } catch (error) {
    return { ok: false, message: String((error as Error)?.message ?? error) }
  }
}

export async function removeContext(sessionId: string, index: number): Promise<void> {
  try {
    const data = await apiPost('/obsidian-workbench/context' + enc({ session: sessionId }), { action: 'remove', index })
    if (data && data.ok) {
      snapshot = {
        ...snapshot,
        contextEntries: Array.isArray(data.entries) ? data.entries : [],
        contextTotal: data.totalChars ?? 0,
      }
      emit()
    }
  } catch {
    /* 静默 */
  }
}

export async function clearContext(sessionId: string): Promise<void> {
  try {
    const data = await apiPost('/obsidian-workbench/context' + enc({ session: sessionId }), { action: 'clear' })
    if (data && data.ok) {
      snapshot = { ...snapshot, contextEntries: [], contextTotal: 0 }
      emit()
    }
  } catch {
    /* 静默 */
  }
}

export function enc(params: Record<string, string>): string {
  const usp = new URLSearchParams()
  for (const key of Object.keys(params)) {
    if (params[key]) usp.set(key, params[key])
  }
  const q = usp.toString()
  return q ? '?' + q : ''
}
