/**
 * NavPanel：左侧 Vault 导航（Gate 2E 视觉重构）。
 * - 文件/搜索/标签/最近带图标 Tab；文件夹层级懒加载展开/折叠；当前文件高亮；
 * - 文件/文件夹图标；路径 tooltip；loading skeleton；空状态与错误状态；键盘导航。
 * 复用后端 tree/search/tags/recent（目录懒加载，不重写索引后端）。
 */
import React, { useEffect, useState, useCallback, useRef } from 'react'
import { apiGet, enc } from '../api.js'
import { activateVault, getSnapshot, subscribe, openNoteInReader, toggleLeft } from '../store.js'
import { useSyncExternalStore } from 'react'
import { useVault } from '../vault/useVault.js'
import {
  IconFolder, IconFolderOpen, IconFile, IconSearch, IconTag, IconClock,
  IconClose, IconChevronRight, IconChevronDown,
} from '../document/Icons.js'

interface TreeNode {
  name: string
  rel: string
  size: number
  mtime: number
  ext: string
}

interface DirNode { name: string; rel: string }

type LoadState = 'idle' | 'loading' | 'ok' | 'error'

function FileIcon(props: { rel: string }): React.ReactElement {
  const md = /\.md$/i.test(props.rel)
  return React.createElement('span', { className: 'obw-nav-fileicon' + (md ? ' obw-nav-fileicon-md' : '') },
    md ? React.createElement(IconFile, { size: 14 }) : React.createElement(IconFile, { size: 14 }),
  )
}

/** 递归目录节点：懒加载子目录。 */
function DirRow(props: {
  name: string
  rel: string
  depth: number
  activePath: string
  onOpen(path: string, heading?: string, line?: number): void
}): React.ReactElement {
  const [open, setOpen] = useState(false)
  const [state, setState] = useState<LoadState>('idle')
  const [dirs, setDirs] = useState<DirNode[]>([])
  const [files, setFiles] = useState<TreeNode[]>([])
  const [expanded, setExpanded] = useState<Set<string>>(new Set())

  const vaultId = getSnapshot().state?.activeVaultId ?? ''

  const load = useCallback((): void => {
    if (!vaultId) return
    setState('loading')
    apiGet('/obsidian-workbench/tree' + enc({ vault: vaultId, path: props.rel })).then((data) => {
      if (data && data.ok) {
        setDirs(data.dirs ?? [])
        setFiles(data.files ?? [])
        setState('ok')
      } else {
        setState('error')
      }
    }).catch(() => setState('error'))
  }, [vaultId, props.rel])

  const toggle = (): void => {
    const next = !open
    setOpen(next)
    if (next && state === 'idle') load()
  }

  return React.createElement('div', { className: 'obw-nav-node' },
    React.createElement('div', {
      className: 'obw-nav-row obw-nav-dir',
      style: { paddingLeft: 6 + props.depth * 14 },
      role: 'treeitem',
      'aria-expanded': open,
      tabIndex: 0,
      title: props.rel,
      onClick: toggle,
      onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle() } },
    },
      React.createElement('span', { className: 'obw-nav-chev' }, open ? React.createElement(IconChevronDown, { size: 12 }) : React.createElement(IconChevronRight, { size: 12 })),
      React.createElement('span', { className: 'obw-nav-ic' }, open ? React.createElement(IconFolderOpen, { size: 15 }) : React.createElement(IconFolder, { size: 15 })),
      React.createElement('span', { className: 'obw-nav-label' }, props.name),
    ),
    open && state === 'loading' && React.createElement('div', { className: 'obw-nav-skeleton' },
      React.createElement('div', { className: 'obw-skel obw-skel-line', style: { width: '70%' } }),
      React.createElement('div', { className: 'obw-skel obw-skel-line', style: { width: '45%' } }),
    ),
    open && state === 'error' && React.createElement('div', { className: 'obw-nav-error' }, '加载失败'),
    open && state === 'ok' && React.createElement('div', { className: 'obw-nav-children' },
      dirs.map((d) => React.createElement(DirRow, {
        key: d.rel, name: d.name, rel: d.rel, depth: props.depth + 1, activePath: props.activePath, onOpen: props.onOpen,
      })),
      files.map((f) => React.createElement(FileRow, {
        key: f.rel, f, depth: props.depth + 1, active: props.activePath === f.rel, onOpen: props.onOpen,
      })),
      dirs.length === 0 && files.length === 0 && React.createElement('div', { className: 'obw-nav-empty-mini' }, '空目录'),
    ),
  )
}

function FileRow(props: {
  f: TreeNode
  depth: number
  active: boolean
  onOpen(path: string, heading?: string, line?: number): void
}): React.ReactElement {
  const { f, depth } = props
  return React.createElement('div', {
    className: 'obw-nav-row obw-nav-file' + (props.active ? ' obw-nav-file-active' : ''),
    style: { paddingLeft: 6 + depth * 14 },
    role: 'treeitem',
    tabIndex: 0,
    title: f.rel + (f.size ? ' · ' + f.size + ' B' : ''),
    onClick: () => props.onOpen(f.rel),
    onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); props.onOpen(f.rel) } },
  },
    React.createElement('span', { className: 'obw-nav-chev obw-nav-chev-none' }),
    React.createElement(FileIcon, { rel: f.rel }),
    React.createElement('span', { className: 'obw-nav-label' }, f.name),
    props.active && React.createElement('span', { className: 'obw-nav-active-dot' }),
  )
}

export function NavPanel(): React.ReactElement {
  const snap = useSyncExternalStore(subscribe, getSnapshot)
  const [tab, setTab] = useState<'files' | 'search' | 'tags' | 'recent'>('files')
  const [dirs, setDirs] = useState<DirNode[]>([])
  const [files, setFiles] = useState<TreeNode[]>([])
  const [err, setErr] = useState('')
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<any[]>([])
  const [tags, setTags] = useState<{ tag: string; count: number }[]>([])
  const [recent, setRecent] = useState<any[]>([])
  const [searching, setSearching] = useState(false)
  const [loadingTree, setLoadingTree] = useState(false)
  const searchRef = useRef<HTMLInputElement | null>(null)
  // Gate 1：切换 Vault 的"立即反馈"——目标 id 先行落到选择框，状态机走 connecting/indexing
  const [switchingTo, setSwitchingTo] = useState('')

  const vaultId = snap.state?.activeVaultId ?? ''
  const vaults = snap.state?.vaults ?? []
  const selectValue = switchingTo || vaultId
  const targetId = selectValue
  const targetPhase = useVault(targetId)

  const loadTree = useCallback((): void => {
    if (!vaultId) return
    setLoadingTree(true)
    apiGet('/obsidian-workbench/tree' + enc({ vault: vaultId })).then((data) => {
      setLoadingTree(false)
      if (data && data.ok) {
        setDirs(data.dirs ?? [])
        setFiles(data.files ?? [])
        setErr('')
      } else {
        setErr((data && data.message) || '读取目录失败')
      }
    }).catch((e) => {
      setLoadingTree(false)
      setErr(String((e as Error)?.message ?? e))
    })
  }, [vaultId])

  useEffect(() => { loadTree() }, [loadTree])

  useEffect(() => {
    if (tab === 'tags' && vaultId) {
      apiGet('/obsidian-workbench/tags' + enc({ vault: vaultId })).then((data) => {
        if (data && data.ok) setTags(data.tags ?? [])
      }).catch(() => {})
    }
    if (tab === 'recent' && vaultId) {
      apiGet('/obsidian-workbench/recent' + enc({ vault: vaultId, limit: '60' })).then((data) => {
        if (data && data.ok) setRecent(data.recent ?? [])
      }).catch(() => {})
    }
    if (tab === 'search') {
      window.setTimeout(() => searchRef.current?.focus(), 0)
    }
  }, [tab, vaultId])

  const runSearch = (q: string): void => {
    if (!vaultId || !q.trim()) return
    setSearching(true)
    apiGet('/obsidian-workbench/search' + enc({ vault: vaultId, q, limit: '60' })).then((data) => {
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
    openNoteInReader({ vaultId, vaultName: vault?.name ?? '', relPath: rel, heading, startLine: line, endLine: line })
  }

  const activate = (id: string): void => {
    if (!id) return
    setSwitchingTo(id)
    const result = activateVault(id)
    // 重复点击进行中的 Vault：连接器拒绝，选择框回到真实活动值
    if (!result.accepted && result.reason === 'busy') setSwitchingTo('')
  }

  // 后端确认 activeVaultId 切换完成后，选择框回到真实活动值
  useEffect(() => {
    if (switchingTo && snap.state?.activeVaultId === switchingTo) setSwitchingTo('')
  }, [switchingTo, snap.state?.activeVaultId])

  const activePath = snap.openNote?.relPath ?? ''

  const TABS: Array<[typeof tab, string, React.ReactNode]> = [
    ['files', '文件', React.createElement(IconFolder, { size: 14 })],
    ['search', '搜索', React.createElement(IconSearch, { size: 14 })],
    ['tags', '标签', React.createElement(IconTag, { size: 14 })],
    ['recent', '最近', React.createElement(IconClock, { size: 14 })],
  ]

  return React.createElement('div', { className: 'obw-nav' },
    React.createElement('div', { className: 'obw-nav-head' },
      React.createElement('span', { className: 'obw-nav-title' }, 'Obsidian 笔记'),
      React.createElement('select', {
        className: 'obw-nav-vault',
        value: selectValue,
        title: '切换 Vault',
        onChange: (e: { target: { value: string } }) => activate(e.target.value),
      }, vaults.map((v) => React.createElement('option', { key: v.id, value: v.id }, v.name))),
      React.createElement('button', { className: 'obw-tb-btn obw-tb-btn-ghost', title: '关闭导航', 'aria-label': '关闭导航', onClick: () => toggleLeft(false) }, React.createElement(IconClose, { size: 14 })),
    ),
    (targetPhase.phase === 'connecting' || targetPhase.phase === 'indexing' || targetPhase.phase === 'error') && React.createElement('div', { className: 'obw-nav-status obw-nav-status-' + targetPhase.phase },
      React.createElement('span', { className: 'obw-nav-status-text' },
        targetPhase.glyph + ' ' + targetPhase.statusText +
        (targetPhase.phase === 'indexing' && targetPhase.elapsedText !== '—' ? '（' + targetPhase.elapsedText + '）' : ''),
      ),
      targetPhase.phase === 'error' && React.createElement('button', { className: 'obw-nav-status-retry', onClick: targetPhase.retry }, '重试'),
    ),
    !vaultId && React.createElement('div', { className: 'obw-nav-empty' },
      React.createElement('div', { className: 'obw-nav-empty-title' }, '尚未配置 Vault'),
      React.createElement('div', { className: 'obw-nav-empty-desc' }, '请到「设置 → Obsidian 工作台」添加并授权一个 Obsidian Vault。'),
    ),
    vaultId && React.createElement(React.Fragment, null,
      React.createElement('div', { className: 'obw-nav-tabs', role: 'tablist' },
        TABS.map(([key, label, icon]) => React.createElement('button', {
          key: key,
          type: 'button',
          role: 'tab',
          'aria-selected': tab === key,
          className: 'obw-nav-tab' + (tab === key ? ' obw-nav-tab-active' : ''),
          onClick: () => setTab(key),
        }, icon, React.createElement('span', {}, label))),
      ),
      tab === 'files' && React.createElement('div', { className: 'obw-nav-body' },
        loadingTree && React.createElement('div', { className: 'obw-nav-skeleton' },
          React.createElement('div', { className: 'obw-skel obw-skel-line', style: { width: '80%' } }),
          React.createElement('div', { className: 'obw-skel obw-skel-line', style: { width: '55%' } }),
          React.createElement('div', { className: 'obw-skel obw-skel-line', style: { width: '65%' } }),
        ),
        !loadingTree && err && React.createElement('div', { className: 'obw-nav-error' }, err),
        !loadingTree && !err && React.createElement('div', { className: 'obw-nav-tree', role: 'tree', 'aria-label': 'Vault 文件树' },
          dirs.map((d) => React.createElement(DirRow, { key: d.rel, name: d.name, rel: d.rel, depth: 0, activePath, onOpen: open })),
          files.map((f) => React.createElement(FileRow, { key: f.rel, f, depth: 0, active: activePath === f.rel, onOpen: open })),
          dirs.length === 0 && files.length === 0 && React.createElement('div', { className: 'obw-nav-empty' },
            React.createElement('div', { className: 'obw-nav-empty-title' }, 'Vault 为空'),
            React.createElement('div', { className: 'obw-nav-empty-desc' }, '该 Vault 下还没有 Markdown 笔记。'),
          ),
        ),
      ),
      tab === 'search' && React.createElement('div', { className: 'obw-nav-body' },
        React.createElement('div', { className: 'obw-nav-searchbar' },
          React.createElement('span', { className: 'obw-nav-search-ic' }, React.createElement(IconSearch, { size: 14 })),
          React.createElement('input', {
            ref: searchRef,
            className: 'obw-nav-search-input',
            placeholder: '搜索笔记内容…',
            value: query,
            onChange: (e: { target: { value: string } }) => setQuery(e.target.value),
            onKeyDown: (e: { key: string }) => { if (e.key === 'Enter') runSearch(query) },
          }),
        ),
        React.createElement('div', { className: 'obw-nav-scroll' },
          searching && React.createElement('div', { className: 'obw-nav-search-status' }, '搜索中…'),
          hits.map((hit, idx) => React.createElement('div', {
            key: hit.path + idx,
            className: 'obw-nav-hit' + (activePath === hit.path ? ' obw-nav-hit-active' : ''),
            role: 'button',
            tabIndex: 0,
            title: hit.path,
            onClick: () => open(hit.path, undefined, hit.lines && hit.lines[0] && hit.lines[0].line),
            onKeyDown: (e) => { if (e.key === 'Enter') open(hit.path, undefined, hit.lines && hit.lines[0] && hit.lines[0].line) },
          },
            React.createElement('div', { className: 'obw-nav-hit-title' }, React.createElement(FileIcon, { rel: hit.path }), React.createElement('span', {}, hit.title || hit.path)),
            React.createElement('div', { className: 'obw-nav-hit-snippet' }, (hit.lines ?? []).map((l: { line: number; text: string }) => l.text).join(' ').slice(0, 180)),
          )),
          !searching && hits.length === 0 && query.trim() && React.createElement('div', { className: 'obw-nav-search-status' }, '未找到匹配内容。'),
          !searching && hits.length === 0 && !query.trim() && React.createElement('div', { className: 'obw-nav-search-status' }, '输入检索词后回车。'),
        ),
      ),
      tab === 'tags' && React.createElement('div', { className: 'obw-nav-body obw-nav-scroll' },
        tags.length === 0 && React.createElement('div', { className: 'obw-nav-empty' }, '暂无标签。'),
        tags.map((t) => React.createElement('div', {
          key: t.tag,
          className: 'obw-nav-tag-row',
          role: 'button',
          tabIndex: 0,
          onClick: () => { setTab('search'); setQuery(t.tag); runSearch(t.tag) },
          onKeyDown: (e) => { if (e.key === 'Enter') { setTab('search'); setQuery(t.tag); runSearch(t.tag) } },
        },
          React.createElement(IconTag, { size: 13 }),
          React.createElement('span', { className: 'obw-nav-tag-name' }, t.tag),
          React.createElement('span', { className: 'obw-nav-tag-count' }, String(t.count)),
        )),
      ),
      tab === 'recent' && React.createElement('div', { className: 'obw-nav-body obw-nav-scroll' },
        recent.length === 0 && React.createElement('div', { className: 'obw-nav-empty' }, '暂无最近打开记录。'),
        recent.map((r) => React.createElement('div', {
          key: r.path,
          className: 'obw-nav-recent-row' + (activePath === r.path ? ' obw-nav-recent-active' : ''),
          role: 'button',
          tabIndex: 0,
          title: r.path,
          onClick: () => open(r.path),
          onKeyDown: (e) => { if (e.key === 'Enter') open(r.path) },
        },
          React.createElement(FileIcon, { rel: r.path }),
          React.createElement('span', { className: 'obw-nav-label' }, r.title || r.path),
        )),
      ),
    ),
  )
}
