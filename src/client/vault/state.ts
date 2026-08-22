/**
 * Vault 连接状态机（Gate 1 / alpha.3，纯逻辑、Node 可测）。
 * 状态：disconnected → connecting → indexing → connected；任意阶段可入 error；error 可重试。
 * 不使用 boolean connected：UI 依据 phase 渲染连接中/索引中/完成/错误/未连接五种形态。
 */

export type VaultPhase = 'disconnected' | 'connecting' | 'connected' | 'indexing' | 'error'

export interface VaultPhaseState {
  phase: VaultPhase
  /** error 阶段的错误信息（连接失败/超时等），供重试与展示。 */
  error?: string
  /** 本次连接发起时间（connecting 起点）。 */
  startedAt?: number
  /** 进入 indexing 的时间（索引耗时起点）。 */
  indexingStartedAt?: number
  /** 到达 connected/error 的时间。 */
  finishedAt?: number
  /** 索引最近一次同步时间。 */
  lastIndexAt?: number
  /** 已索引文件数（索引中渐进显示）。 */
  files?: number
  /** 已索引标题数。 */
  headings?: number
}

/** GET /state 中与连接状态水合有关的最小 Vault 形状。 */
export interface VaultServerState {
  active: boolean
  indexing?: boolean
  stats?: {
    files?: number
    headings?: number
    lastSyncAt?: number | null
  } | null
}

export type VaultPhaseEvent =
  | { type: 'request' }
  | { type: 'activate-ok' }
  | { type: 'index-progress'; files?: number; headings?: number }
  | { type: 'index-done'; files: number; headings: number; lastIndexAt?: number | null }
  | { type: 'fail'; message: string }
  | { type: 'reset' }

export const VAULT_PHASES: readonly VaultPhase[] = ['disconnected', 'connecting', 'connected', 'indexing', 'error']

/** connecting / indexing 视为"进行中"：按钮应禁用防重复点击。 */
export const VAULT_BUSY_PHASES: ReadonlySet<VaultPhase> = new Set<VaultPhase>(['connecting', 'indexing'])

export function isVaultBusy(state: VaultPhaseState | null | undefined): boolean {
  return !!state && VAULT_BUSY_PHASES.has(state.phase)
}

export function initialVaultPhase(): VaultPhaseState {
  return { phase: 'disconnected' }
}

/**
 * 用后端权威状态水合页面刷新后的本地状态机。
 *
 * 本地 connecting/indexing/error 属于一次仍在进行或需要用户处理的交互，不能被普通
 * refreshState 覆盖；其余状态以 active/indexing/stats 为准。这样页面重载后，当前
 * Vault 不会错误回到“未连接”，切换到新 Vault 后旧卡片也不会残留“已连接”。
 */
export function hydrateVaultPhase(
  current: VaultPhaseState | null | undefined,
  server: VaultServerState,
  now: number,
): VaultPhaseState {
  if (current && (isVaultBusy(current) || current.phase === 'error')) return current
  const stats = server.stats ?? null
  if (server.indexing) {
    return {
      phase: 'indexing',
      startedAt: current?.startedAt ?? now,
      indexingStartedAt: current?.indexingStartedAt ?? now,
      files: stats?.files,
      headings: stats?.headings,
    }
  }
  if (server.active) {
    return {
      phase: 'connected',
      // 服务刚重启时索引对象可能尚未按需加载，此时 active=true 仍是已连接；
      // 数量保持未知（—），不能伪造成 0，也不能卡在没有轮询器的 indexing。
      files: stats?.files,
      headings: stats?.headings,
      lastIndexAt: stats?.lastSyncAt ?? undefined,
      startedAt: current?.startedAt,
      indexingStartedAt: current?.indexingStartedAt,
      finishedAt: current?.finishedAt ?? now,
    }
  }
  return initialVaultPhase()
}

/**
 * 纯状态迁移。now 由调用方注入（测试用假时钟）。
 * 进行中状态收到重复 request 时保持原状态不变（重复点击保护）。
 */
export function vaultPhaseReducer(state: VaultPhaseState | null | undefined, event: VaultPhaseEvent, now: number): VaultPhaseState {
  const base = state ?? initialVaultPhase()
  switch (event.type) {
    case 'request': {
      if (isVaultBusy(base)) return base
      return { phase: 'connecting', startedAt: now }
    }
    case 'activate-ok': {
      if (base.phase !== 'connecting') return base
      return { ...base, phase: 'indexing', indexingStartedAt: now }
    }
    case 'index-progress': {
      if (base.phase !== 'indexing') return base
      return { ...base, files: event.files ?? base.files, headings: event.headings ?? base.headings }
    }
    case 'index-done': {
      if (base.phase !== 'indexing') return base
      return {
        phase: 'connected',
        files: event.files,
        headings: event.headings,
        lastIndexAt: event.lastIndexAt ?? now,
        startedAt: base.startedAt,
        indexingStartedAt: base.indexingStartedAt,
        finishedAt: now,
      }
    }
    case 'fail': {
      if (base.phase === 'error') return base
      return { ...base, phase: 'error', error: event.message, finishedAt: now }
    }
    case 'reset':
      return initialVaultPhase()
    default:
      return base
  }
}

/** 状态文案（UI 展示）。 */
export function vaultStatusText(state: VaultPhaseState | null | undefined): string {
  switch (state?.phase) {
    case 'connecting': return '正在连接 Vault'
    case 'indexing': return '正在建立索引'
    case 'connected': return '已连接'
    case 'error': return '连接失败'
    case 'disconnected': return '未连接'
    default: return '未连接'
  }
}

/** 状态图形符号（🟡/🔄/✅/⛔/⚪）。 */
export function vaultStatusGlyph(state: VaultPhaseState | null | undefined): string {
  switch (state?.phase) {
    case 'connecting': return '🟡'
    case 'indexing': return '🔄'
    case 'connected': return '✅'
    case 'error': return '⛔'
    default: return '⚪'
  }
}

/** 索引状态文案（与连接状态分开展示）。 */
export function vaultIndexStatusText(state: VaultPhaseState | null | undefined): string {
  if (!state) return '未索引'
  switch (state.phase) {
    case 'connecting': return '等待索引'
    case 'indexing': return '索引中'
    case 'connected': return state.lastIndexAt != null ? '索引完成' : '已就绪'
    case 'error': return '索引失败'
    default: return '未索引'
  }
}

/** 耗时（ms）：connecting 显示连接耗时；indexing 显示索引进行中耗时；完成后显示索引总耗时。 */
export function vaultElapsedMs(state: VaultPhaseState | null | undefined, now: number): number | null {
  if (!state) return null
  if (state.phase === 'connecting' && state.startedAt != null) return Math.max(0, now - state.startedAt)
  if (state.phase === 'indexing' && state.indexingStartedAt != null) return Math.max(0, now - state.indexingStartedAt)
  if ((state.phase === 'connected' || state.phase === 'error') && state.indexingStartedAt != null && state.finishedAt != null) {
    return Math.max(0, state.finishedAt - state.indexingStartedAt)
  }
  return null
}

/** 耗时格式化：<1s / 2.4s / 1m5s。 */
export function formatElapsed(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return '—'
  if (ms < 1000) return '<1s'
  const s = ms / 1000
  if (s < 60) return s.toFixed(1).replace(/\.0$/, '') + 's'
  const m = Math.floor(s / 60)
  const rest = Math.round(s % 60)
  return m + 'm' + (rest > 0 ? rest + 's' : '')
}
