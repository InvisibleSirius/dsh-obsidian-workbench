/**
 * DocumentHeader：文档工作区顶部文档栏（Gate 2B）。
 * 高频操作：返回/前进、笔记图标、标题、面包屑、阅读/编辑/分屏、辅助栏、在 Obsidian 打开、Focus、更多、关闭。
 * 全部按钮带 icon + tooltip + aria-label；不再用等权重文字横向铺满。
 */
import React, { useState, useRef, useEffect } from 'react'
import {
  IconBack, IconForward, IconClose, IconEye, IconEdit, IconSplit, IconList,
  IconFocus, IconUnfocus, IconExternal, IconMore, IconFile, IconBot, IconLink,
  IconRefresh,
} from './Icons.js'
import type { NoteDocument } from './useNoteDocument.js'
import { openInObsidian } from './useNoteDocument.js'
import { setDocMode, setFocused, toggleAside, toggleRight, readerBack, readerForward, enqueueCompare } from '../store.js'
import type { WorkbenchSnapshot } from '../store.js'

function IconBtn(props: {
  title: string
  onClick?(): void
  disabled?: boolean
  active?: boolean
  children?: React.ReactNode
  label?: string
  className?: string
}): React.ReactElement {
  return React.createElement('button', {
    className: 'obw-tb-btn' + (props.active ? ' obw-tb-btn-active' : '') + (props.label ? ' obw-tb-btn-text' : '') + (props.className ? ' ' + props.className : ''),
    type: 'button',
    title: props.title,
    'aria-label': props.title,
    disabled: props.disabled,
    onClick: props.onClick,
  }, props.children, props.label ? React.createElement('span', { className: 'obw-tb-label' }, props.label) : null)
}

/** 阅读/编辑/分屏 三段式模式切换器。 */
function ModeSwitcher(props: { doc: NoteDocument; snap: WorkbenchSnapshot }): React.ReactElement {
  const mode = props.snap.docMode
  const canEdit = props.doc.canEdit
  const items: Array<{ key: 'view' | 'edit' | 'split'; label: string; icon: React.ReactNode; title: string }> = [
    { key: 'view', label: '阅读', icon: React.createElement(IconEye, {}), title: '阅读模式' },
    { key: 'edit', label: '编辑', icon: React.createElement(IconEdit, {}), title: '编辑 Markdown 源码' },
    { key: 'split', label: '分屏', icon: React.createElement(IconSplit, {}), title: '源码 + 实时预览' },
  ]
  return React.createElement('div', { className: 'obw-mode-switch obw-tb-group', role: 'group', 'aria-label': '文档模式' },
    items.map((it) => React.createElement('button', {
      key: it.key,
      type: 'button',
      className: 'obw-mode-item' + (mode === it.key ? ' obw-mode-item-active' : ''),
      title: it.title,
      'aria-label': it.title,
      'aria-pressed': mode === it.key,
      disabled: it.key !== 'view' && !canEdit,
      onClick: () => setDocMode(it.key),
    }, it.icon, React.createElement('span', { className: 'obw-tb-label' }, it.label))),
  )
}

/** 更多菜单：低频文档/笔记操作。 */
function MoreMenu(props: { doc: NoteDocument; snap: WorkbenchSnapshot }): React.ReactElement {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent): void => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') setOpen(false) }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('mousedown', onDown); window.removeEventListener('keydown', onKey) }
  }, [open])

  const items: Array<{ label: string; icon: React.ReactNode; onClick(): void; disabled?: boolean; title?: string }> = [
    { label: '加入上下文', icon: React.createElement(IconPlusIcon, {}), onClick: () => props.doc.addFullNote(), disabled: !props.doc.raw },
    { label: '询问当前笔记', icon: React.createElement(IconBot, { size: 15 }), onClick: () => props.doc.askNote(), disabled: !props.doc.raw },
    { label: '询问当前标题', icon: React.createElement(IconList, { size: 15 }), onClick: () => props.doc.askHeading(), disabled: !props.doc.raw },
    { label: '询问选中文本', icon: React.createElement(IconLink, { size: 15 }), onClick: () => props.doc.onSelectText(), disabled: !props.doc.raw },
    { label: '比较两篇', icon: React.createElement(IconSplit, { size: 15 }), onClick: () => { const r = compareMaybe(props.doc); if (!r) props.doc.showToast('需要先打开至少两篇笔记（可用 ← 回到上一篇）。') }, title: '与上一篇打开的笔记比较' },
    { label: '复制定位', icon: React.createElement(IconLink, { size: 15 }), onClick: () => props.doc.copyLocator(), disabled: !props.doc.raw },
    { label: '重新加载', icon: React.createElement(IconRefresh, { size: 15 }), onClick: () => props.doc.reloadFromDisk(true), disabled: !props.doc.raw, title: '放弃未保存修改并重载磁盘内容' },
    { label: '撤销 AI 修改', icon: React.createElement(IconUndoI, { size: 15 }), onClick: () => props.doc.doUndoAi(), disabled: !props.doc.undoState.available, title: props.doc.undoState.available ? '撤销最近一次 AI 修改（仅一次）' : '没有可撤销的 AI 修改' },
    { label: props.snap.asideOpen ? '收起辅助栏' : '展开辅助栏', icon: React.createElement(IconList, { size: 15 }), onClick: () => toggleAside(), title: '目录 / 反向链接 / 属性' },
    { label: '在 Obsidian 打开', icon: React.createElement(IconExternal, { size: 15 }), onClick: () => props.doc.raw && openInObsidian(props.doc.raw.vaultName, props.doc.raw.relPath), disabled: !props.doc.raw },
    { label: props.snap.focused ? '退出 Focus' : 'Focus 专注模式', icon: React.createElement(props.snap.focused ? IconUnfocus : IconFocus, { size: 15 }), onClick: () => setFocused(!props.snap.focused) },
  ]

  return React.createElement('div', { ref, className: 'obw-more' + (open ? ' obw-more-open' : '') },
    React.createElement(IconBtn, { title: '更多操作', onClick: () => setOpen(!open) }, React.createElement(IconMore, {})),
    open && React.createElement('div', { className: 'obw-more-menu', role: 'menu' },
      items.map((it, i) => React.createElement('button', {
        key: i,
        type: 'button',
        role: 'menuitem',
        className: 'obw-more-item',
        disabled: it.disabled,
        title: it.title,
        onClick: () => { setOpen(false); it.onClick() },
      }, it.icon, React.createElement('span', {}, it.label))),
    ),
  )
}

function IconPlusIcon(p: { size?: number }): React.ReactElement {
  const s = p.size ?? 15
  return React.createElement('svg', { width: s, height: s, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', 'aria-hidden': true, focusable: 'false' },
    React.createElement('path', { d: 'M4 12h16M12 4v16' }))
}
function IconUndoI(p: { size?: number }): React.ReactElement {
  const s = p.size ?? 15
  return React.createElement('svg', { width: s, height: s, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, focusable: 'false' },
    React.createElement('path', { d: 'M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3' }))
}
function compareMaybe(doc: NoteDocument): boolean {
  const snap = doc.snap
  if (snap.readerStack.length < 2 || snap.readerIndex <= 0) return false
  const current = snap.readerStack[snap.readerIndex]
  const previous = snap.readerStack[snap.readerIndex - 1]
  enqueueCompare(previous, current)
  return true
}

export function DocumentHeader(props: { doc: NoteDocument; snap: WorkbenchSnapshot }): React.ReactElement {
  const { doc, snap } = props
  const raw = doc.raw
  const openNote = snap.openNote
  const title = raw ? raw.title : (openNote ? openNote.relPath : '')
  const vaultName = raw ? raw.vaultName : (openNote ? openNote.vaultName : '')
  const relPath = raw ? raw.relPath : (openNote ? openNote.relPath : '')
  const breadcrumb = relPath.includes('/') ? relPath.slice(0, relPath.lastIndexOf('/')) : ''

  if (!openNote) return React.createElement('div', { className: 'obw-docbar' })

  return React.createElement('header', { className: 'obw-docbar' },
    React.createElement('div', { className: 'obw-docbar-start' },
      React.createElement(IconBtn, { title: '上一个笔记', disabled: snap.readerIndex <= 0, onClick: readerBack }, React.createElement(IconBack, {})),
      React.createElement(IconBtn, { title: '下一个笔记', disabled: snap.readerIndex >= snap.readerStack.length - 1, onClick: readerForward }, React.createElement(IconForward, {})),
      React.createElement('span', { className: 'obw-docbar-note-icon obw-tb-icon', 'aria-hidden': true }, React.createElement(IconFile, {})),
      React.createElement('div', { className: 'obw-docbar-title-wrap' },
        React.createElement('div', { className: 'obw-docbar-title', title: title },
          doc.dirty ? React.createElement('span', { className: 'obw-dirty-dot', title: '未保存' }, '●') : null,
          React.createElement('span', {}, title)),
        React.createElement('div', { className: 'obw-docbar-crumb', title: (vaultName ? vaultName + '/' : '') + relPath },
          React.createElement('span', { className: 'obw-crumb-vault' }, vaultName || 'Vault'),
          breadcrumb ? React.createElement(React.Fragment, null,
            React.createElement('span', { className: 'obw-crumb-sep' }, '/'),
            React.createElement('span', { className: 'obw-crumb-path' }, breadcrumb)) : null,
        ),
      ),
    ),
    React.createElement('div', { className: 'obw-docbar-center' },
      React.createElement(ModeSwitcher, { doc, snap }),
    ),
    React.createElement('div', { className: 'obw-docbar-end' },
      React.createElement(IconBtn, {
        title: '询问当前笔记',
        className: 'obw-header-optional obw-header-ask',
        disabled: !raw,
        onClick: () => doc.askNote(),
      }, React.createElement(IconBot, { size: 15 })),
      React.createElement(IconBtn, {
        title: (snap.asideOpen ? '收起' : '展开') + '辅助栏（目录 / 反向链接 / 属性）',
        className: 'obw-header-optional obw-header-aside',
        active: snap.asideOpen,
        onClick: () => toggleAside(),
      }, React.createElement(IconList, {})),
      React.createElement(IconBtn, {
        title: '在 Obsidian 打开',
        className: 'obw-header-optional obw-header-external',
        disabled: !raw,
        onClick: () => raw && openInObsidian(raw.vaultName, raw.relPath),
      }, React.createElement(IconExternal, {})),
      React.createElement(IconBtn, {
        title: snap.focused ? '退出 Focus（Esc）' : 'Focus 专注模式',
        className: 'obw-header-optional obw-header-focus',
        active: snap.focused,
        onClick: () => setFocused(!snap.focused),
      }, snap.focused ? React.createElement(IconUnfocus, {}) : React.createElement(IconFocus, {})),
      React.createElement(MoreMenu, { doc, snap }),
      React.createElement('div', { className: 'obw-tb-divider' }),
      React.createElement(IconBtn, { title: '关闭文档工作区', onClick: () => toggleRight(false) }, React.createElement(IconClose, {})),
    ),
  )
}
