/**
 * 工作台全局 store（root scope 抽屉与 session scope 组件共享）。
 * React.useSyncExternalStore 兼容：subscribe/getSnapshot。
 */
import { apiGet, apiPost } from './api.js'
import type { WorkbenchState } from './api.js'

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
}

export interface AiActionRequest {
  /** 操作类型：改写/精简/扩写/学术化/解释/提取要点/补充论证/检查逻辑/自定义 */
  operation: string
  /** 选中的原文（必须与编辑器选区逐字一致） */
  selectionText: string
  /** 选区所在笔记相对路径 */
  path: string
  /** 选区起始行（1-based，估算） */
  startLine: number
  /** 自定义指令（仅 operation==='custom' 时非空） */
  customInstruction?: string
  /** 笔记当前 contentHash（接受时冲突校验） */
  expectedHash: string
  label: string
}

export interface WorkbenchSnapshot {
  state: WorkbenchState | null
  stateError: string
  leftOpen: boolean
  rightOpen: boolean
  leftWidth: number
  rightWidth: number
  openNote: OpenNoteRef | null
  readerStack: OpenNoteRef[]
  readerIndex: number
  contextEntries: ContextEntryView[]
  contextTotal: number
  contextBudget: number
  selectionText: string
  pendingAsk: { question: string; withSelection: boolean } | null
  pendingContextAdd: { items: { path: string; heading?: string; startLine?: number; endLine?: number; selectionText?: string }[]; label: string } | null
  pendingAiAction: AiActionRequest | null
  activeSessionId: string
  version: number
}

const DEFAULT_STATE: WorkbenchState = { activeVaultId: '', writeMode: 'off', maxContextChars: 24000, backupEnabled: true, lastSaveAt: null, lastAiEditAt: null, vaults: [] }

let snapshot: WorkbenchSnapshot = {
  state: null,
  stateError: '',
  leftOpen: false,
  rightOpen: false,
  leftWidth: 300,
  rightWidth: 480,
  openNote: null,
  readerStack: [],
  readerIndex: -1,
  contextEntries: [],
  contextTotal: 0,
  contextBudget: 24000,
  selectionText: '',
  pendingAsk: null,
  pendingContextAdd: null,
  pendingAiAction: null,
  activeSessionId: '',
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

/** 当前活动会话（InputButton 消费 pendingAsk 时记录；Reader 用它轮询 AI 建议）。 */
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
      snapshot = { ...snapshot, state: data as WorkbenchState, stateError: '' }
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
  snapshot = { ...snapshot, rightOpen: force !== undefined ? force : !snapshot.rightOpen }
  emit()
}

export function setLeftWidth(width: number): void {
  snapshot = { ...snapshot, leftWidth: Math.min(Math.max(width, 220), 640) }
  emit()
}

export function setRightWidth(width: number): void {
  snapshot = { ...snapshot, rightWidth: Math.min(Math.max(width, 320), 960) }
  emit()
}

export function setSelectionText(text: string): void {
  snapshot = { ...snapshot, selectionText: text }
  emit()
}

/** root scope 组件请求“询问”：由 session scope 组件消费并写入输入框。 */
export function setPendingAsk(ask: { question: string; withSelection: boolean }): void {
  snapshot = { ...snapshot, pendingAsk: ask }
  emit()
}

export function takePendingAsk(): { question: string; withSelection: boolean } | null {
  const ask = snapshot.pendingAsk
  if (ask) snapshot = { ...snapshot, pendingAsk: null }
  emit()
  return ask
}

/** root scope 组件请求“加入上下文”：由 session scope 组件消费（它持有 sessionId）。 */
export function setPendingContextAdd(add: { items: { path: string; heading?: string; startLine?: number; endLine?: number; selectionText?: string }[]; label: string }): void {
  snapshot = { ...snapshot, pendingContextAdd: add }
  emit()
}

export function takePendingContextAdd(): { items: { path: string; heading?: string; startLine?: number; endLine?: number; selectionText?: string }[]; label: string } | null {
  const add = snapshot.pendingContextAdd
  if (add) snapshot = { ...snapshot, pendingContextAdd: null }
  emit()
  return add
}

/** root scope 组件请求“AI 编辑操作”：由 session scope 组件消费并填入明确指令（绝不直接写文件）。 */
export function setPendingAiAction(action: AiActionRequest): void {
  snapshot = { ...snapshot, pendingAiAction: action }
  emit()
}

export function takePendingAiAction(): AiActionRequest | null {
  const action = snapshot.pendingAiAction
  if (action) snapshot = { ...snapshot, pendingAiAction: null }
  emit()
  return action
}

export async function activateVault(id: string): Promise<void> {
  try {
    const data = await apiPost('/obsidian-workbench/vaults', { action: 'activate', id })
    if (data && data.ok) await refreshState()
  } catch {
    /* 静默 */
  }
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
  snapshot = {
    ...snapshot,
    pendingContextAdd: {
      items: [
        { path: previous.relPath },
        { path: current.relPath },
      ],
      label: previous.relPath + ' ↔ ' + current.relPath,
    },
    pendingAsk: {
      question: '请比较这两篇笔记（已加入上下文，见上方 chips）：「' + (previous.vaultName + '/' + previous.relPath) + '」与「' + (current.vaultName + '/' + current.relPath) + '」。请指出：1) 各自的核心内容与结论；2) 相同点；3) 不同点或矛盾之处；4) 可能的关联。回答引用必须使用 [vault:...] 格式。',
      withSelection: false,
    },
  }
  emit()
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

export async function addContext(sessionId: string, items: { path: string; heading?: string; startLine?: number; endLine?: number; selectionText?: string }[], vaultId?: string): Promise<{ ok: boolean; message?: string }> {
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
