/**
 * Vault 连接编排器（Gate 1 / alpha.3，纯逻辑、Node 可测）。
 * 职责：发起 activate → 轮询 /state 直到索引就绪 → 收敛到 connected；
 * 失败/超时 → error（可重试）。API 与时钟全部可注入，测试可模拟慢索引与后端失败。
 * 重复点击保护：connecting/indexing 期间再次 connect 直接拒绝（不重复发请求）。
 */
import { isVaultBusy, vaultPhaseReducer, type VaultPhaseEvent, type VaultPhaseState } from './state.js'
import { formatElapsed } from './state.js'

export interface VaultIndexSnapshot {
  files?: number
  headings?: number
  lastIndexAt?: number | null
  /** 后端是否正在重建索引。 */
  indexing?: boolean
  /** true = 索引已就绪（stats 可见且不再索引中）。 */
  ready: boolean
}

export interface VaultConnectorApi {
  /** 激活 Vault（POST /vaults activate）。ok=false 或抛错 → error 态。 */
  activate(id: string): Promise<{ ok: boolean; message?: string }>
  /** 读取索引状态（GET /state 的对应 vault 条目）。 */
  fetchIndex(id: string): Promise<VaultIndexSnapshot>
}

export interface VaultConnectorTimers {
  now(): number
  setInterval(cb: () => void, ms: number): unknown
  clearInterval(handle: unknown): void
}

const DEFAULT_TIMERS: VaultConnectorTimers = {
  now: () => Date.now(),
  setInterval: (cb, ms) => setInterval(cb, ms),
  clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
}

export interface VaultConnectorOptions {
  api: VaultConnectorApi
  timers?: VaultConnectorTimers
  pollIntervalMs?: number
  timeoutMs?: number
  /** 每次状态迁移回调（store 写入快照并触发重渲染）。 */
  onState(vaultId: string, state: VaultPhaseState): void
}

export interface VaultConnectResult {
  accepted: boolean
  reason?: 'busy'
}

export interface VaultConnector {
  connect(vaultId: string): VaultConnectResult
  stateOf(vaultId: string): VaultPhaseState
  dispose(): void
}

interface Run {
  token: number
  poll: unknown | null
  startedAt: number
  polling: boolean
}

export function createVaultConnector(options: VaultConnectorOptions): VaultConnector {
  const timers = options.timers ?? DEFAULT_TIMERS
  const pollIntervalMs = options.pollIntervalMs ?? 500
  const timeoutMs = options.timeoutMs ?? 60_000
  const states = new Map<string, VaultPhaseState>()
  const runs = new Map<string, Run>()
  let tokenSeq = 0

  function emit(vaultId: string, event: VaultPhaseEvent): boolean {
    const prev = states.get(vaultId) ?? { phase: 'disconnected' as const }
    const next = vaultPhaseReducer(prev, event, timers.now())
    if (next === prev) return false
    states.set(vaultId, next)
    options.onState(vaultId, next)
    return true
  }

  function isCurrent(vaultId: string, token: number): boolean {
    return runs.get(vaultId)?.token === token
  }

  function finishRun(vaultId: string, token: number): void {
    if (!isCurrent(vaultId, token)) return
    const run = runs.get(vaultId)
    if (run && run.poll != null) timers.clearInterval(run.poll)
    runs.delete(vaultId)
  }

  function connect(vaultId: string): VaultConnectResult {
    const prev = states.get(vaultId) ?? { phase: 'disconnected' as const }
    // pending 禁止重复点击：connecting/indexing 期间忽略新请求
    if (isVaultBusy(prev)) return { accepted: false, reason: 'busy' }
    const token = ++tokenSeq
    emit(vaultId, { type: 'request' })
    runs.set(vaultId, { token, poll: null, startedAt: timers.now(), polling: false })
    void runActivate(vaultId, token)
    return { accepted: true }
  }

  async function runActivate(vaultId: string, token: number): Promise<void> {
    let result: { ok: boolean; message?: string }
    try {
      result = await options.api.activate(vaultId)
    } catch (error) {
      result = { ok: false, message: String((error as Error)?.message ?? error) }
    }
    if (!isCurrent(vaultId, token)) return
    if (!result.ok) {
      emit(vaultId, { type: 'fail', message: result.message || '连接 Vault 失败' })
      finishRun(vaultId, token)
      return
    }
    emit(vaultId, { type: 'activate-ok' })
    startPolling(vaultId, token)
  }

  function startPolling(vaultId: string, token: number): void {
    const poll = timers.setInterval(() => {
      void pollOnce(vaultId, token)
    }, pollIntervalMs)
    const run = runs.get(vaultId)
    if (run) run.poll = poll
    // 立即首查：激活成功后马上反馈索引进度
    void pollOnce(vaultId, token)
  }

  async function pollOnce(vaultId: string, token: number): Promise<void> {
    const run = runs.get(vaultId)
    if (!run || run.token !== token || run.polling) return
    run.polling = true
    try {
      if (timers.now() - run.startedAt > timeoutMs) {
        emit(vaultId, { type: 'fail', message: '索引建立超时（超过 ' + formatElapsed(timeoutMs) + '），可点击重试。' })
        finishRun(vaultId, token)
        return
      }
      let snap: VaultIndexSnapshot
      try {
        snap = await options.api.fetchIndex(vaultId)
      } catch (error) {
        emit(vaultId, { type: 'fail', message: '读取索引状态失败：' + String((error as Error)?.message ?? error) })
        finishRun(vaultId, token)
        return
      }
      if (!isCurrent(vaultId, token)) return
      emit(vaultId, { type: 'index-progress', files: snap.files, headings: snap.headings })
      if (snap.ready) {
        emit(vaultId, { type: 'index-done', files: snap.files ?? 0, headings: snap.headings ?? 0, lastIndexAt: snap.lastIndexAt ?? null })
        finishRun(vaultId, token)
      }
    } finally {
      const cur = runs.get(vaultId)
      if (cur && cur.token === token) cur.polling = false
    }
  }

  function stateOf(vaultId: string): VaultPhaseState {
    return states.get(vaultId) ?? { phase: 'disconnected' }
  }

  function dispose(): void {
    for (const [vaultId, run] of runs) {
      if (run.poll != null) timers.clearInterval(run.poll)
      runs.delete(vaultId)
    }
  }

  return { connect, stateOf, dispose }
}
