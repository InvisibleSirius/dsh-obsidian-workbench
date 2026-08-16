/**
 * SettingsPage：settings.section 设置页。
 * Vault 授权（添加/发现候选/确认）、激活、移除、写开关、索引状态与重建。
 */
import React, { useEffect, useState } from 'react'
import { apiGet, apiPost } from '../api.js'
import { refreshState, getSnapshot, subscribe } from '../store.js'
import { useSyncExternalStore } from 'react'

export function SettingsPage(): React.ReactElement {
  const snap = useSyncExternalStore(subscribe, getSnapshot)
  const [path, setPath] = useState('')
  const [name, setName] = useState('')
  const [status, setStatus] = useState('')
  const [err, setErr] = useState('')
  const [candidates, setCandidates] = useState<{ path: string; name: string }[]>([])
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void refreshState()
  }, [])

  const discover = (): void => {
    setBusy(true)
    apiGet('/obsidian-workbench/discover').then((d) => {
      setBusy(false)
      if (d && d.ok) setCandidates(d.candidates ?? [])
    }).catch(() => setBusy(false))
  }

  const add = (p: string, n: string, confirm: boolean): void => {
    setBusy(true)
    setErr('')
    setStatus('')
    apiPost('/obsidian-workbench/vaults', { action: 'add', path: p, name: n, confirm }).then((d) => {
      setBusy(false)
      if (d && d.ok) {
        setStatus('已授权 Vault：' + d.vault.name + '（' + d.vault.root + '）。默认只读。')
        void refreshState()
      } else {
        setErr((d && d.message) || '添加失败')
      }
    }).catch((e) => {
      setBusy(false)
      setErr(String((e as Error)?.message ?? e))
    })
  }

  const remove = (id: string): void => {
    apiPost('/obsidian-workbench/vaults', { action: 'remove', id }).then(() => void refreshState()).catch(() => {})
  }

  const rebuild = (id: string): void => {
    setBusy(true)
    apiPost('/obsidian-workbench/index', { action: 'rebuild', vault_id: id }).then((d) => {
      setBusy(false)
      if (d && d.ok) {
        setStatus('索引完成：' + d.files + ' 个文件（后端：' + d.backend + '）')
        void refreshState()
      } else {
        setErr((d && d.message) || '重建失败')
      }
    }).catch((e) => {
      setBusy(false)
      setErr(String((e as Error)?.message ?? e))
    })
  }

  const toggleWrite = (id: string, allowWrite: boolean): void => {
    apiPost('/obsidian-workbench/vault-write', { vault_id: id, allowWrite }).then((d) => {
      if (d && d.ok) void refreshState()
      else setErr((d && d.message) || '切换失败')
    }).catch((e) => setErr(String((e as Error)?.message ?? e)))
  }

  const vaults = snap.state?.vaults ?? []
  const writeMode = snap.state?.writeMode ?? 'off'

  return React.createElement('div', { style: { padding: '8px 0 28px', maxWidth: 980 } },
    React.createElement('h2', { style: { margin: '4px 0 10px' } }, 'Obsidian 工作台'),
    React.createElement('p', { className: 'obw-muted', style: { fontSize: 13 } },
      '授权本机 Obsidian Vault 供对话检索与引用。默认只读；索引仅保存在本机（~/.dsh/storages/obsidian-workbench）。写入默认关闭，开启后每次写入都需要审批。'),
    React.createElement('div', { style: { margin: '10px 0' } },
      React.createElement('input', {
        className: 'obw-input',
        style: { maxWidth: 460, marginRight: 8 },
        placeholder: '/Users/…/MyVault（Vault 目录绝对路径）',
        value: path,
        onChange: (e: { target: { value: string } }) => setPath(e.target.value),
      }),
      React.createElement('input', {
        className: 'obw-input',
        style: { maxWidth: 180, marginRight: 8 },
        placeholder: '显示名称（可选）',
        value: name,
        onChange: (e: { target: { value: string } }) => setName(e.target.value),
      }),
      React.createElement('button', { className: 'obw-btn', disabled: busy || !path.trim(), onClick: () => add(path, name, true) }, '添加并授权'),
      React.createElement('button', { className: 'obw-btn', style: { marginLeft: 8 }, disabled: busy, onClick: discover }, '自动发现候选'),
    ),
    candidates.length > 0 && React.createElement('div', { style: { margin: '8px 0' } },
      candidates.map((c) => React.createElement('div', { key: c.path, className: 'obw-row', style: { display: 'flex', gap: 8 } },
        React.createElement('span', { style: { flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, c.name + ' — ' + c.path),
        React.createElement('button', { className: 'obw-btn', onClick: () => add(c.path, c.name, true) }, '授权'),
      )),
    ),
    vaults.map((v) => React.createElement('div', {
      key: v.id,
      style: { border: '1px solid var(--dsw-alias-border-l2, rgba(255,255,255,.14))', borderRadius: 12, padding: '10px 14px', margin: '8px 0' },
    },
      React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' } },
        React.createElement('strong', {}, v.name),
        v.active && React.createElement('span', { className: 'obw-muted' }, '当前'),
        React.createElement('span', { className: 'obw-muted', style: { flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, v.path),
        !v.active && React.createElement('button', { className: 'obw-btn', onClick: () => apiPost('/obsidian-workbench/vaults', { action: 'activate', id: v.id }).then(() => void refreshState()) }, '激活'),
        React.createElement('button', { className: 'obw-btn', onClick: () => rebuild(v.id) }, '重建索引'),
        React.createElement('button', {
          className: 'obw-btn',
          style: v.allowWrite ? { color: 'var(--dsw-alias-state-warn-primary, #d29922)' } : {},
          title: v.allowWrite ? '关闭该 Vault 的写入授权' : '开启该 Vault 的写入授权（每次写入仍需审批）',
          onClick: () => toggleWrite(v.id, !v.allowWrite),
        }, v.allowWrite ? '写入：开' : '写入：关'),
        React.createElement('button', { className: 'obw-btn obw-btn-danger', onClick: () => remove(v.id) }, '移除'),
      ),
      v.stats && React.createElement('div', { className: 'obw-muted', style: { marginTop: 6 } },
        '索引：' + (v.stats as Record<string, unknown>).files + ' 文件 · ' + (v.stats as Record<string, unknown>).headings + ' 标题 · ' + (v.stats as Record<string, unknown>).links + ' 链接 · ' + (v.stats as Record<string, unknown>).tags + ' 标签 · 后端 ' + (v.stats as Record<string, unknown>).backend),
    )),
    vaults.length === 0 && React.createElement('div', { className: 'obw-muted', style: { margin: '10px 0' } }, '尚未授权任何 Vault。'),
    React.createElement('div', { className: 'obw-muted', style: { marginTop: 10 } },
      '全局写入模式：' + (writeMode === 'off' ? '关闭（只读）' : '开启（需审批）') + ' · 当前仅支持在设置中切换。'),
    status && React.createElement('div', { style: { marginTop: 10, color: 'var(--dsw-alias-state-success-primary, #68d89b)', fontSize: 13 } }, status),
    err && React.createElement('div', { style: { marginTop: 10, color: 'var(--dsw-alias-state-error-primary, #ff8686)', fontSize: 13 } }, err),
  )
}
