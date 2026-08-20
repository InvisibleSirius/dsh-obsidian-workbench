/**
 * VaultCard（Gate 1 / alpha.3）：单个 Vault 的连接状态卡片。
 * - 明确状态机五态：未连接 / 连接中 / 索引中 / 已连接 / 错误；
 * - 连接中 🟡、索引 🔄 立即反馈，展示文件数 / 标题数 / 索引状态 / 耗时；
 * - 按钮：pending 禁用防重复点击、错误可重试、成功显示完成状态。
 */
import React from 'react'
import type { VaultSummary } from '../api.js'
import { useVault } from '../vault/useVault.js'
import { vaultIndexStatusText } from '../vault/state.js'

export function VaultCard(props: {
  vault: VaultSummary
  onRebuild(): void
  onRemove(): void
  onToggleWrite(): void
  confirmRemove: boolean
  rebuildBusy?: boolean
}): React.ReactElement {
  const v = props.vault
  const { phaseState, busy, statusText, glyph, indexStatusText, elapsedText, connect, retry } = useVault(v.id)
  const stats = v.stats as Record<string, unknown> | null
  const files = phaseState.files != null ? phaseState.files : (stats?.files as number | undefined)
  const headings = phaseState.headings != null ? phaseState.headings : (stats?.headings as number | undefined)
  const connected = phaseState.phase === 'connected'
  const failed = phaseState.phase === 'error'
  const connecting = phaseState.phase === 'connecting'
  const indexing = phaseState.phase === 'indexing'

  const filesText = files != null ? String(files) : (indexing ? '…' : '—')
  const headingsText = headings != null ? String(headings) : '—'
  const busyLabel = connecting ? '连接中…' : '索引中…'

  const primary = React.createElement('button', {
    className: 'obw-btn',
    disabled: busy || props.rebuildBusy,
    title: busy ? '操作进行中，请稍候' : failed ? '重新连接该 Vault' : '连接该 Vault',
    onClick: failed ? retry : connect,
  }, failed ? '重试' : (busy ? busyLabel : '连接'))

  return React.createElement('div', {
    className: 'obw-vault-card',
    'data-obw-vault-phase': phaseState.phase,
  },
    React.createElement('div', { className: 'obw-vault-card-head' },
      React.createElement('span', { className: 'obw-vault-card-name' }, v.name),
      React.createElement('span', {
        className: 'obw-vault-phase obw-vault-phase-' + phaseState.phase,
        title: statusText,
      }, glyph + ' ' + statusText),
      v.active && React.createElement('span', { className: 'obw-vault-card-active' }, '当前'),
      React.createElement('span', { className: 'obw-vault-card-path', title: v.path }, v.path),
    ),
    React.createElement('div', { className: 'obw-vault-card-stats' },
      React.createElement('span', { className: 'obw-vault-card-stat' }, '文件数 ', React.createElement('b', {}, filesText)),
      React.createElement('span', { className: 'obw-vault-card-stat' }, '标题数 ', React.createElement('b', {}, headingsText)),
      React.createElement('span', { className: 'obw-vault-card-stat' }, '索引状态 ', React.createElement('b', {}, indexStatusText)),
      React.createElement('span', { className: 'obw-vault-card-stat' }, '耗时 ', React.createElement('b', {}, elapsedText)),
    ),
    failed && React.createElement('div', { className: 'obw-vault-card-error' },
      React.createElement('span', {}, (phaseState.error || '连接失败') + '　'),
      React.createElement('button', { className: 'obw-btn', onClick: retry }, '重试'),
    ),
    React.createElement('div', { className: 'obw-vault-card-actions' },
      primary,
      React.createElement('button', {
        className: 'obw-btn',
        disabled: busy || props.rebuildBusy,
        title: '重建该 Vault 的本地索引',
        onClick: props.onRebuild,
      }, props.rebuildBusy ? '重建中…' : '重建索引'),
      React.createElement('button', {
        className: 'obw-btn',
        style: v.allowWrite ? { color: 'var(--dsw-alias-state-warn-primary, #d29922)' } : {},
        title: v.allowWrite ? '关闭该 Vault 的写入授权（回到只读）' : '开启 AI 辅助编辑模式：手动保存免审批，AI 修改仍需 Diff 接受',
        onClick: props.onToggleWrite,
      }, v.allowWrite ? '编辑：开' : '编辑：关'),
      React.createElement('button', {
        className: 'obw-btn obw-btn-danger',
        disabled: busy,
        onClick: props.onRemove,
      }, props.confirmRemove ? '确认断开？' : '断开'),
    ),
    !busy && !failed && connected && React.createElement('div', { className: 'obw-vault-card-done' }, '✅ 连接完成：' + filesText + ' 个文件 · ' + headingsText + ' 个标题' + (phaseState.lastIndexAt ? ' · ' + new Date(phaseState.lastIndexAt).toLocaleTimeString() + ' 更新' : '')),
  )
}
