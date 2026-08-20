/**
 * useVault：Vault 连接状态 Hook（Gate 1 / alpha.3）。
 * 从 store 读取 vaultPhases[vaultId] 的状态机快照，busy 时用计时器驱动耗时刷新；
 * 暴露 connect/retry 动作（store 层有重复点击保护）。
 */
import React, { useEffect, useState } from 'react'
import { activateVault, getSnapshot, retryVault, subscribe } from '../store.js'
import {
  formatElapsed,
  isVaultBusy,
  vaultElapsedMs,
  vaultIndexStatusText,
  vaultStatusGlyph,
  vaultStatusText,
  type VaultPhaseState,
} from './state.js'

export interface UseVaultResult {
  phaseState: VaultPhaseState
  /** 状态机当前阶段（disconnected/connecting/connected/indexing/error）。 */
  phase: VaultPhaseState['phase']
  /** connecting / indexing 进行中。 */
  busy: boolean
  statusText: string
  glyph: string
  indexStatusText: string
  elapsedMs: number | null
  elapsedText: string
  connect(): void
  retry(): void
}

export function useVault(vaultId: string): UseVaultResult {
  const snap = React.useSyncExternalStore(subscribe, getSnapshot)
  const phaseState: VaultPhaseState = snap.vaultPhases[vaultId] ?? { phase: 'disconnected' }
  const busy = isVaultBusy(phaseState)
  const [, setTick] = useState(0)

  // 进行中每秒刷新一次耗时展示
  useEffect(() => {
    if (!busy) return
    const handle = window.setInterval(() => setTick((t) => t + 1), 500)
    return () => window.clearInterval(handle)
  }, [busy])

  const elapsedMs = vaultElapsedMs(phaseState, Date.now())
  return {
    phaseState,
    phase: phaseState.phase,
    busy,
    statusText: vaultStatusText(phaseState),
    glyph: vaultStatusGlyph(phaseState),
    indexStatusText: vaultIndexStatusText(phaseState),
    elapsedMs,
    elapsedText: formatElapsed(elapsedMs),
    connect: () => {
      activateVault(vaultId)
    },
    retry: () => {
      retryVault(vaultId)
    },
  }
}
