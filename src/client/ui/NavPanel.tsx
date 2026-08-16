/**
 * NavPanel：左侧 Vault 导航（文件树 / 搜索 / 标签 / 最近）。
 */
import React, { useEffect, useState } from 'react'
import { apiGet, enc } from '../api.js'
import { getSnapshot, subscribe, openNoteInReader, toggleLeft } from '../store.js'
import { useSyncExternalStore } from 'react'

interface TreeNode {
  name: string
  rel: string
  size: number
  mtime: number
  ext: string
}

export function NavPanel(): React.ReactElement {
  const snap = useSyncExternalStore(subscribe, getSnapshot)
  const [tab, setTab] = useState<'files' | 'search' | 'tags' | 'recent'>('files')
  const [dir, setDir] = useState('')
  const [dirs, setDirs] = useState<TreeNode[]>([])
  const [files, setFiles] = useState<TreeNode[]>([])
  const [err, setErr] = useState('')
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<any[]>([])
  const [tags, setTags] = useState<{ tag: string; count: number }[]>([])
  const [recent, setRecent] = useState<any[]>([])
  const [searching, setSearching] = useState(false)

  const vaultId = snap.state?.activeVaultId ?? ''
  const vaults = snap.state?.vaults ?? []

  const loadTree = (): void => {
    if (!vaultId) return
    apiGet('/obsidian-workbench/tree' + enc({ vault: vaultId, path: dir })).then((data) => {
      if (data && data.ok) {
        setDirs(data.dirs)
        setFiles(data.files)
        setErr('')
      } else {
        setErr((data && data.message) || '读取目录失败')
      }
    }).catch((e) => setErr(String((e as Error)?.message ?? e)))
  }

  useEffect(() => {
    loadTree()
  }, [vaultId, dir])

  useEffect(() => {
    if (tab === 'tags' && vaultId) {
      apiGet('/obsidian-workbench/tags' + enc({ vault: vaultId })).then((data) => {
        if (data && data.ok) setTags(data.tags ?? [])
      }).catch(() => {})
    }
    if (tab === 'recent' && vaultId) {
      apiGet('/obsidian-workbench/recent' + enc({ vault: vaultId, limit: '50' })).then((data) => {
        if (data && data.ok) setRecent(data.recent ?? [])
      }).catch(() => {})
    }
  }, [tab, vaultId])

  const runSearch = (q: string): void => {
    if (!vaultId || !q.trim()) return
    setSearching(true)
    apiGet('/obsidian-workbench/search' + enc({ vault: vaultId, q, limit: '50' })).then((data) => {
      setSearching(false)
      if (data && data.ok) setHits(data.hits ?? [])
      else setErr((data && data.message) || '搜索失败')
    }).catch((e) => {
      setSearching(false)
      setErr(String((e as Error)?.message ?? e))
    })
  }

  const open = (rel: string, heading?: string, line?: number): void => {
    const vault = vaults.find((v) => v.id === vaultId)
    openNoteInReader({
      vaultId,
      vaultName: vault?.name ?? '',
      relPath: rel,
      heading,
      startLine: line,
      endLine: line,
    })
  }

  const activate = (id: string): void => {
    void import('../store.js').then((mod) => mod.activateVault(id))
  }

  return React.createElement('div', { style: { display: 'flex', flexDirection: 'column', height: '100%' } },
    React.createElement('div', { className: 'obw-head' },
      React.createElement('span', { className: 'obw-title' }, 'Obsidian 笔记'),
      React.createElement('select', {
        className: 'obw-input',
        style: { flex: 1, minWidth: 0 },
        value: vaultId,
        onChange: (e: { target: { value: string } }) => activate(e.target.value),
      }, vaults.map((v) => React.createElement('option', { key: v.id, value: v.id }, v.name))),
      React.createElement('button', { className: 'obw-btn', title: '关闭', onClick: () => toggleLeft(false) }, '×'),
    ),
    !vaultId && React.createElement('div', { className: 'obw-scroll' },
      React.createElement('div', { className: 'obw-muted' }, '尚未配置 Vault。请到「设置 → Obsidian 工作台」添加并授权一个 Obsidian Vault。'),
    ),
    vaultId && React.createElement(React.Fragment, null,
      React.createElement('div', { className: 'obw-tabs' },
        [['files', '文件'], ['search', '搜索'], ['tags', '标签'], ['recent', '最近']].map((entry) => (
          React.createElement('div', {
            key: entry[0],
            className: 'obw-tab' + (tab === entry[0] ? ' obw-tab-active' : ''),
            onClick: () => setTab(entry[0] as 'files' | 'search' | 'tags' | 'recent'),
          }, entry[1])
        )),
      ),
      tab === 'files' && React.createElement(React.Fragment, null,
        React.createElement('div', { className: 'obw-pathbar' }, dir ? dir : '（Vault 根）'),
        React.createElement('div', { className: 'obw-scroll' },
          dir && React.createElement('div', { className: 'obw-row obw-dir', onClick: () => setDir(dir.includes('/') ? dir.slice(0, dir.lastIndexOf('/')) : '') }, '↩ 上一级'),
          dirs.map((d) => React.createElement('div', { key: d.rel, className: 'obw-row obw-dir', onClick: () => setDir(d.rel) }, '📁 ' + d.name)),
          files.map((f) => React.createElement('div', {
            key: f.rel,
            className: 'obw-row obw-file',
            title: f.rel,
            onClick: () => open(f.rel),
          }, /\.md$/i.test(f.name) ? '📄 ' + f.name : '📎 ' + f.name)),
          err && React.createElement('div', { className: 'obw-warn' }, err),
        ),
      ),
      tab === 'search' && React.createElement(React.Fragment, null,
        React.createElement('div', { style: { padding: 8 } },
          React.createElement('input', {
            className: 'obw-input',
            placeholder: '搜索笔记内容…',
            value: query,
            onChange: (e: { target: { value: string } }) => setQuery(e.target.value),
            onKeyDown: (e: { key: string }) => {
              if (e.key === 'Enter') runSearch(query)
            },
          }),
        ),
        React.createElement('div', { className: 'obw-scroll' },
          searching && React.createElement('div', { className: 'obw-muted' }, '搜索中…'),
          hits.map((hit, idx) => React.createElement('div', {
            key: hit.path + idx,
            className: 'obw-row obw-file',
            style: { alignItems: 'flex-start', flexDirection: 'column', gap: 1 },
            onClick: () => open(hit.path, undefined, hit.lines && hit.lines[0] && hit.lines[0].line),
          },
            React.createElement('div', {}, hit.title || hit.path),
            React.createElement('div', { className: 'obw-muted' }, (hit.lines ?? []).map(function (l: { line: number; text: string }) { return l.text }).join(' ').slice(0, 160)),
          )),
          !searching && hits.length === 0 && React.createElement('div', { className: 'obw-muted' }, '输入检索词后回车。'),
        ),
      ),
      tab === 'tags' && React.createElement('div', { className: 'obw-scroll' },
        tags.map((t) => React.createElement('div', {
          key: t.tag,
          className: 'obw-row',
          onClick: () => {
            setTab('search')
            setQuery(t.tag)
            runSearch(t.tag)
          },
        }, '# ' + t.tag + '（' + t.count + '）')),
      ),
      tab === 'recent' && React.createElement('div', { className: 'obw-scroll' },
        recent.map((r) => React.createElement('div', {
          key: r.path,
          className: 'obw-row obw-file',
          onClick: () => open(r.path),
        }, r.title || r.path)),
        recent.length === 0 && React.createElement('div', { className: 'obw-muted' }, '暂无最近打开记录。'),
      ),
    ),
  )
}
