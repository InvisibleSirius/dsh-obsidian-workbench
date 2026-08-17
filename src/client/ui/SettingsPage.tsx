/**
 * SettingsPage：settings.section 设置页（Phase 1 连接体验 + Phase 5 模式面板）。
 * 选择/填写/验证 Vault、连接（激活）/断开（移除）、文件数、重建索引、
 * 写入模式与备份开关展示、最近保存/AI 修改、操作日志入口。
 */
import React, { useEffect, useState } from 'react'
import { apiGet, apiPost, validateVaultPath, pickFolder, oplogUrl } from '../api.js'
import { refreshState, getSnapshot, subscribe } from '../store.js'
import { useSyncExternalStore } from 'react'

interface Candidate { path: string; name: string }
interface OpRow { ts?: number; action?: string; path?: string; code?: string; outcome?: string }

export function SettingsPage(): React.ReactElement {
  const snap = useSyncExternalStore(subscribe, getSnapshot)
  const [path, setPath] = useState('')
  const [name, setName] = useState('')
  const [status, setStatus] = useState('')
  const [err, setErr] = useState('')
  const [candidates, setCandidates] = useState<Candidate[]>([])
  const [busy, setBusy] = useState(false)
  const [validated, setValidated] = useState<{ root: string; name: string; fileCount: number; hasObsidian: boolean } | null>(null)
  const [confirmRemove, setConfirmRemove] = useState('')
  const [showOplog, setShowOplog] = useState(false)
  const [oplog, setOplog] = useState<OpRow[]>([])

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

  const validate = (p: string): void => {
    if (!p.trim()) return
    setBusy(true)
    setErr('')
    setValidated(null)
    void validateVaultPath(p.trim()).then((d) => {
      setBusy(false)
      if (d && d.ok) {
        setValidated(d)
        setStatus('验证通过：' + d.name + '（' + d.fileCount + ' 个 Markdown 文件' + (d.hasObsidian ? '，检测到 .obsidian' : '') + '）')
      } else {
        setErr((d && d.message) || '验证失败')
      }
    }).catch((e) => {
      setBusy(false)
      setErr(String((e as Error)?.message ?? e))
    })
  }

  const pick = (): void => {
    setBusy(true)
    setErr('')
    void pickFolder().then((d) => {
      setBusy(false)
      if (d && d.ok) {
        setPath(d.root)
        setName(d.name)
        setValidated(d)
        setStatus('已选择：' + d.name + '（' + d.fileCount + ' 个 Markdown 文件）')
      } else {
        setErr((d && d.message) || '未选择目录')
      }
    }).catch((e) => {
      setBusy(false)
      setErr(String((e as Error)?.message ?? e))
    })
  }

  const add = (p: string, n: string, confirm: boolean): void => {
    setBusy(true)
    setErr('')
    setStatus('')
    apiPost('/obsidian-workbench/vaults', { action: 'add', path: p, name: n, confirm }).then((d) => {
      setBusy(false)
      if (d && d.ok) {
        setStatus('已连接 Vault：' + d.vault.name + '（' + d.vault.root + '）。默认只读。')
        setValidated(null)
        setPath('')
        setName('')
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
    if (confirmRemove !== id) {
      setConfirmRemove(id)
      return
    }
    setConfirmRemove('')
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

  const loadOplog = (): void => {
    setShowOplog((v) => !v)
    if (!showOplog) {
      apiGet(oplogUrl(30)).then((d) => {
        if (d && d.ok) setOplog(d.ops ?? [])
      }).catch(() => {})
    }
  }

  const vaults = snap.state?.vaults ?? []
  const writeMode = snap.state?.writeMode ?? 'off'
  const backupEnabled = snap.state?.backupEnabled ?? true
  const fmtTime = (t: number | null | undefined): string => (t ? new Date(t).toLocaleString() : '—')

  return React.createElement('div', { style: { padding: '8px 0 28px', maxWidth: 980 } },
    React.createElement('h2', { style: { margin: '4px 0 10px' } }, 'Obsidian 工作台'),
    React.createElement('p', { className: 'obw-muted', style: { fontSize: 13 } },
      '直接连接本机 Obsidian Vault：不复制、不导入，读取与编辑同一批 Markdown 文件。默认只读；索引仅保存在本机（~/.dsh/storages/obsidian-workbench）。'),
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
      React.createElement('button', { className: 'obw-btn', disabled: busy || !path.trim(), onClick: () => add(path, name, true) }, '连接 Vault'),
      React.createElement('button', { className: 'obw-btn', style: { marginLeft: 8 }, disabled: busy || !path.trim(), onClick: () => validate(path) }, '验证路径'),
      React.createElement('button', { className: 'obw-btn', style: { marginLeft: 8 }, disabled: busy, title: '打开系统文件夹选择对话框（仅 macOS）', onClick: pick }, '选择文件夹…'),
      React.createElement('button', { className: 'obw-btn', style: { marginLeft: 8 }, disabled: busy, onClick: discover }, '自动发现候选'),
    ),
    candidates.length > 0 && React.createElement('div', { style: { margin: '8px 0' } },
      candidates.map((c) => React.createElement('div', { key: c.path, className: 'obw-row', style: { display: 'flex', gap: 8 } },
        React.createElement('span', { style: { flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, c.name + ' — ' + c.path),
        React.createElement('button', { className: 'obw-btn', onClick: () => add(c.path, c.name, true) }, '连接'),
      )),
    ),
    vaults.map((v) => React.createElement('div', {
      key: v.id,
      style: { border: '1px solid var(--dsw-alias-border-l2, rgba(255,255,255,.14))', borderRadius: 12, padding: '10px 14px', margin: '8px 0' },
    },
      React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' } },
        React.createElement('strong', {}, v.name),
        v.active && React.createElement('span', { style: { color: 'var(--dsw-alias-state-success-primary, #68d89b)', fontSize: 12 } }, '● 已连接'),
        React.createElement('span', { className: 'obw-muted', style: { flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, v.path),
        !v.active && React.createElement('button', { className: 'obw-btn', onClick: () => apiPost('/obsidian-workbench/vaults', { action: 'activate', id: v.id }).then(() => void refreshState()) }, '连接'),
        React.createElement('button', { className: 'obw-btn', onClick: () => rebuild(v.id) }, '重建索引'),
        React.createElement('button', {
          className: 'obw-btn',
          style: v.allowWrite ? { color: 'var(--dsw-alias-state-warn-primary, #d29922)' } : {},
          title: v.allowWrite ? '关闭该 Vault 的写入授权（回到只读）' : '开启 AI 辅助编辑模式：手动保存免审批，AI 修改仍需 Diff 接受',
          onClick: () => toggleWrite(v.id, !v.allowWrite),
        }, v.allowWrite ? '编辑：开' : '编辑：关'),
        React.createElement('button', {
          className: 'obw-btn obw-btn-danger',
          onClick: () => remove(v.id),
        }, confirmRemove === v.id ? '确认断开？' : '断开'),
      ),
      React.createElement('div', { className: 'obw-muted', style: { marginTop: 6 } },
        'Markdown 文件：' + ((v.stats as Record<string, unknown> | null)?.files ?? '索引中…') +
        ' · ' + ((v.stats as Record<string, unknown> | null)?.headings ?? 0) + ' 标题 · 后端 ' + ((v.stats as Record<string, unknown> | null)?.backend ?? '-') +
        ' · 写入：' + (v.allowWrite ? '允许（AI 辅助编辑）' : '只读'),
      ),
    )),
    vaults.length === 0 && React.createElement('div', { className: 'obw-muted', style: { margin: '10px 0' } }, '尚未连接任何 Vault：填写路径或点击“选择文件夹…”。'),
    React.createElement('div', { style: { marginTop: 12, padding: '10px 14px', border: '1px solid var(--dsw-alias-border-l2, rgba(255,255,255,.14))', borderRadius: 12 } },
      React.createElement('div', { style: { fontWeight: 600, marginBottom: 6 } }, '写入与安全状态'),
      React.createElement('div', { className: 'obw-muted', style: { fontSize: 12, lineHeight: 1.8 } },
        React.createElement('div', {}, '全局模式：' + (writeMode === 'off' ? '只读（阅读/检索/问答）' : 'AI 辅助编辑（手动保存 + AI 建议需 Diff 接受）')),
        React.createElement('div', {}, '备份：' + (backupEnabled ? '开启（保存前自动备份 .dshbak）' : '关闭')),
        React.createElement('div', {}, '最近一次保存：' + fmtTime(snap.state?.lastSaveAt)),
        React.createElement('div', {}, '最近一次 AI 修改：' + fmtTime(snap.state?.lastAiEditAt)),
        React.createElement('button', { className: 'obw-btn', style: { marginTop: 6 }, onClick: loadOplog }, showOplog ? '收起操作日志' : '操作日志'),
      ),
    ),
    showOplog && React.createElement('div', { style: { marginTop: 8, maxHeight: 200, overflow: 'auto', background: 'rgba(0,0,0,.25)', borderRadius: 10, padding: 8, fontSize: 11, fontFamily: 'ui-monospace, Menlo, monospace' } },
      oplog.length === 0 && React.createElement('div', { className: 'obw-muted' }, '暂无操作记录。'),
      oplog.map((op, i) => React.createElement('div', { key: i, style: { padding: '2px 0', borderBottom: '1px solid rgba(255,255,255,.06)' } },
        (op.ts ? new Date(op.ts).toLocaleString() : '?') + ' · ' + (op.action ?? '?') + ' · ' + (op.path ?? '') + (op.code ? ' · ' + op.code : '') + (op.outcome ? ' · ' + op.outcome : '')),
      ),
    ),
    status && React.createElement('div', { style: { marginTop: 10, color: 'var(--dsw-alias-state-success-primary, #68d89b)', fontSize: 13 } }, status),
    err && React.createElement('div', { style: { marginTop: 10, color: 'var(--dsw-alias-state-error-primary, #ff8686)', fontSize: 13 } }, err),
  )
}
