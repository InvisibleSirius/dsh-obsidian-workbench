/**
 * DocumentWorkspace：文档工作区（Gate 2A/2C/2D）。
 * - Docked：内嵌在右侧工作区，可拖拽调宽；Focus：全屏悬浮文档画布，Esc 退出。
 * - 顶部文档栏 DocumentHeader + 正文画布 +（可选）右侧辅助栏（目录/反链/属性）。
 * - view / edit / split 三模式由 store.docMode 驱动；编辑区沿用 textarea（Gate 3 换 CodeMirror）。
 */
import React, { useEffect, useRef, useState } from 'react'
import { useSyncExternalStore } from 'react'
import { getSnapshot, subscribe, setRightWidth, setAsideTab, toggleAside, setFocused } from '../store.js'
import { useNoteDocument, AI_OPERATIONS, computeDiff } from './useNoteDocument.js'
import { DocumentHeader } from './DocumentHeader.js'
import { OutlinePanel } from './OutlinePanel.js'
import { BacklinksPanel } from './BacklinksPanel.js'
import { PropertiesTab } from './PropertiesTab.js'
import { MarkdownReadingView } from './MarkdownReadingView.js'
import MarkdownEditor, { MarkdownEditorHandle } from './MarkdownEditor.js'
import type { ProposalView } from '../api.js'

/** 画布最大宽度（阅读舒适度）。 */
const CANVAS_MAX = 820

/** 阅读画布：正文居中 + 滚动 + 标题锚点。 */
function ReadingCanvas(props: { doc: ReturnType<typeof useNoteDocument> }): React.ReactElement {
  const { doc } = props
  return React.createElement('div', {
    className: 'obw-canvas',
    ref: doc.scrollRef,
    onMouseUp: () => {
      const selection = window.getSelection()
      const selected = selection ? selection.toString().trim() : ''
      if (selected) props.doc.setSelectionTextExternal?.(selected)
    },
  },
    doc.loading ? React.createElement('div', { className: 'obw-canvas-state' }, '读取中…')
      : doc.err ? React.createElement('div', { className: 'obw-canvas-state obw-canvas-error' }, doc.err)
        : doc.raw ? React.createElement('div', { className: 'obw-canvas-inner', style: { maxWidth: CANVAS_MAX } },
          React.createElement(MarkdownReadingView, {
            content: doc.raw.content,
            vaultId: doc.raw.vaultId,
            relPath: doc.raw.relPath,
            handlers: doc.renderHandlers,
          }))
          : null,
  )
}

/** 编辑画布：CodeMirror（Gate 3）。 */
function EditCanvas(props: { doc: ReturnType<typeof useNoteDocument> }): React.ReactElement {
  const { doc } = props
  const editorHandle = useRef<MarkdownEditorHandle | null>(null)
  return React.createElement('div', { className: 'obw-editpane' },
    React.createElement(EditToolbar, { doc, handle: editorHandle }),
    doc.external && React.createElement('div', { className: 'obw-banner-warn' },
      React.createElement('span', {}, '⚠ 文件已在外部（如 Obsidian）被修改。'),
      React.createElement('button', { className: 'obw-tb-btn obw-tb-btn-text', onClick: () => doc.reloadFromDisk(true) }, '放弃我的修改并重载'),
      React.createElement('button', { className: 'obw-tb-btn obw-tb-btn-text', onClick: () => doc.setExternal(false) }, '忽略'),
    ),
    doc.conflict && React.createElement('div', { className: 'obw-conflict' },
      React.createElement('div', {}, '保存冲突：文件在打开后被外部修改。你可以重载外部版本，或明确覆盖。'),
      React.createElement('div', { className: 'obw-conflict-actions' },
        React.createElement('button', { className: 'obw-tb-btn obw-tb-btn-text', onClick: () => doc.reloadFromDisk(true) }, '用外部版本重载'),
        React.createElement('button', { className: 'obw-tb-btn obw-tb-btn-text obw-btn-danger', disabled: doc.saving, onClick: doc.forceOverwrite, title: '以编辑器当前内容覆盖外部版本（显式确认）' }, '仍以我的内容覆盖'),
        React.createElement('button', { className: 'obw-tb-btn obw-tb-btn-text', onClick: () => doc.setConflict(null) }, '取消'),
      ),
    ),
    // AI 选区菜单（编辑模式，Gate 4 改为浮动工具栏）
    doc.hasSelection && React.createElement('div', { className: 'obw-ai-menu' },
      React.createElement('div', { className: 'obw-ai-menu-title' }, 'AI 操作（' + doc.selectedText().length + ' 字符）'),
      React.createElement('div', { className: 'obw-ai-menu-actions' },
        AI_OPERATIONS.map((op) => op === '自定义指令'
          ? React.createElement('span', { key: op, className: 'obw-ai-custom' },
            React.createElement('input', { className: 'obw-input obw-ai-custom-input', value: doc.customOp, placeholder: '自定义指令…', onChange: (e) => doc.setCustomOp(e.target.value) }),
            React.createElement('button', { className: 'obw-tb-btn obw-tb-btn-text', onClick: doc.runCustom }, '执行'))
          : React.createElement('button', { key: op, className: 'obw-tb-btn obw-tb-btn-text obw-ai-btn', onClick: () => (op === '询问' ? doc.askSelection() : doc.runAiOperation(op)) }, op)),
      ),
      doc.dirty && React.createElement('div', { className: 'obw-ai-warn' }, '⚠ 有未保存修改：AI 操作将拒绝执行，请先保存或取消修改。'),
    ),
    // Proposal 卡片
    doc.proposals.length > 0 && React.createElement('div', { className: 'obw-proposals' },
      doc.proposals.map((p) => React.createElement(ProposalCard, { key: p.proposalId, p, accepted: doc.acceptingId === p.proposalId, onAccept: () => doc.doAccept(p), onReject: () => doc.doReject(p), onRegen: () => doc.doRegenerate(p) })),
    ),
    React.createElement(MarkdownEditor, {
      ref: editorHandle,
      value: doc.draft,
      onChange: doc.setDraft,
      onSelectionChange: doc.setEditorSelection,
      className: 'obw-cm-edit',
    }),
  )
}

/** 编辑工具栏撤销/重做经 CodeMirror handle（保留 AI 撤销）。 */
function EditToolbar(props: { doc: ReturnType<typeof useNoteDocument>; handle: React.RefObject<MarkdownEditorHandle | null> }): React.ReactElement {
  const { doc, handle } = props
  return React.createElement('div', { className: 'obw-edit-toolbar' },
    React.createElement('button', { className: 'obw-tb-btn obw-tb-btn-text', disabled: doc.saving || !doc.dirty, onClick: doc.doSave, title: '保存（保存为显式用户行为）' }, '保存'),
    React.createElement('button', { className: 'obw-tb-btn obw-tb-btn-text', disabled: !doc.dirty, onClick: () => doc.reloadFromDisk(true), title: '放弃未保存修改恢复磁盘内容' }, '放弃'),
    React.createElement('span', { className: 'obw-edit-tb-sep' }),
    React.createElement('button', { className: 'obw-tb-btn', title: '撤销', onClick: () => handle.current?.undo() }, '撤销'),
    React.createElement('button', { className: 'obw-tb-btn', title: '重做', onClick: () => handle.current?.redo() }, '重做'),
    React.createElement('button', { className: 'obw-tb-btn', disabled: !doc.undoState.available, title: doc.undoState.available ? '撤销最近一次 AI 修改：' + (doc.undoState.path ?? '') : '无 AI 修改可撤销', onClick: doc.doUndoAi }, '撤销 AI'),
    doc.dirty && React.createElement('span', { className: 'obw-dirty-tag' }, '未保存'),
  )
}

function ProposalCard(props: { p: ProposalView; accepted: boolean; onAccept(): void; onReject(): void; onRegen(): void }): React.ReactElement {
  const { p, accepted } = props
  return React.createElement('div', { key: p.proposalId, className: 'obw-proposal' },
    React.createElement('div', { className: 'obw-proposal-head' },
      React.createElement('span', { className: 'obw-proposal-reason' }, '🤖 AI 修改建议 · ' + (p.reason || '修改')),
      React.createElement('span', { className: 'obw-muted' }, new Date(p.createdAt).toLocaleTimeString()),
    ),
    React.createElement('div', { className: 'obw-proposal-block' },
      React.createElement('div', { className: 'obw-proposal-label' }, '原文'),
      React.createElement('pre', { className: 'obw-proposal-pre obw-proposal-old' }, p.oldText.slice(0, 4000)),
    ),
    React.createElement('div', { className: 'obw-proposal-block' },
      React.createElement('div', { className: 'obw-proposal-label' }, '建议文本'),
      React.createElement('pre', { className: 'obw-proposal-pre obw-proposal-new' }, p.newText.slice(0, 4000)),
    ),
    React.createElement('div', { className: 'obw-proposal-block' },
      React.createElement('div', { className: 'obw-proposal-label' }, 'Diff'),
      React.createElement('div', { className: 'obw-diff' },
        computeDiff(p.oldText, p.newText).slice(0, 200).map((line, i) => React.createElement('div', { key: i, className: 'obw-diff-line obw-diff-' + line.kind }, (line.kind === 'del' ? '− ' : line.kind === 'add' ? '+ ' : '  ') + (line.text || ' '))),
      ),
    ),
    React.createElement('div', { className: 'obw-proposal-actions' },
      React.createElement('button', { className: 'obw-tb-btn obw-tb-btn-text', disabled: accepted, title: '接受：Host 再次校验 expectedHash 后原子写盘', onClick: props.onAccept }, accepted ? '应用中…' : '接受'),
      React.createElement('button', { className: 'obw-tb-btn obw-tb-btn-text', onClick: props.onReject }, '拒绝'),
      React.createElement('button', { className: 'obw-tb-btn obw-tb-btn-text', onClick: props.onRegen }, '重新生成'),
    ),
  )
}

/** 分屏：左侧源码 + 右侧实时预览（输入节流 300ms）。 */
function SplitCanvas(props: { doc: ReturnType<typeof useNoteDocument> }): React.ReactElement {
  const { doc } = props
  const [preview, setPreview] = useState(doc.draft)
  const previewTimer = useRef<number | null>(null)
  const editorHandle = useRef<MarkdownEditorHandle | null>(null)
  const srcScrollRef = useRef<HTMLDivElement | null>(null)
  const prevScrollRef = useRef<HTMLDivElement | null>(null)
  const syncing = useRef(false)

  // 输入节流 300ms：昂贵的全量渲染不随着每次击键触发
  useEffect(() => {
    if (previewTimer.current !== null) window.clearTimeout(previewTimer.current)
    previewTimer.current = window.setTimeout(() => setPreview(doc.draft), 300)
    return () => { if (previewTimer.current !== null) window.clearTimeout(previewTimer.current) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.draft])

  // 源码 → 预览 同步滚动（等比例）
  const onSourceScroll = (): void => {
    if (syncing.current) return
    const s = srcScrollRef.current, p = prevScrollRef.current
    if (!s || !p) return
    const ratio = s.scrollHeight - s.clientHeight > 0 ? s.scrollTop / (s.scrollHeight - s.clientHeight) : 0
    syncing.current = true
    p.scrollTop = ratio * (p.scrollHeight - p.clientHeight)
    window.setTimeout(() => { syncing.current = false }, 0)
  }
  const onPreviewScroll = (): void => {
    if (syncing.current) return
    const s = srcScrollRef.current, p = prevScrollRef.current
    if (!s || !p) return
    const ratio = p.scrollHeight - p.clientHeight > 0 ? p.scrollTop / (p.scrollHeight - p.clientHeight) : 0
    syncing.current = true
    s.scrollTop = ratio * (s.scrollHeight - s.clientHeight)
    window.setTimeout(() => { syncing.current = false }, 0)
  }
  // 点击预览标题 → 定位源码
  const previewClick = (e: React.MouseEvent): void => {
    const target = e.target as HTMLElement
    const anchorEl = target.closest('[data-anchor]')
    if (!anchorEl || !doc.raw) return
    const anchor = anchorEl.getAttribute('data-anchor') ?? ''
    const h = doc.raw.outline.find((x) => x.anchor === anchor)
    if (h) editorHandle.current?.scrollToLine(h.line)
  }

  return React.createElement('div', { className: 'obw-split' },
    React.createElement('div', { className: 'obw-split-pane obw-split-source' },
      React.createElement('div', { className: 'obw-split-head' }, 'Markdown 源码'),
      React.createElement('div', { ref: srcScrollRef, className: 'obw-split-scroll' },
        React.createElement(MarkdownEditor, {
          ref: editorHandle,
          value: doc.draft,
          onChange: doc.setDraft,
          onSelectionChange: doc.setEditorSelection,
          className: 'obw-cm-split',
          onScroll: (ratio) => {
            const p = prevScrollRef.current
            if (p) p.scrollTop = ratio * (p.scrollHeight - p.clientHeight)
          },
        }),
      ),
    ),
    React.createElement('div', { className: 'obw-split-pane obw-split-preview' },
      React.createElement('div', { className: 'obw-split-head' }, '实时预览（点击标题定位源码）'),
      React.createElement('div', { ref: prevScrollRef, className: 'obw-split-scroll', onScroll: onPreviewScroll, onClick: previewClick },
        doc.raw
          ? React.createElement('div', { className: 'obw-canvas-inner', style: { maxWidth: '100%' } },
            React.createElement(MarkdownReadingView, { content: preview, vaultId: doc.raw.vaultId, relPath: doc.raw.relPath, handlers: doc.renderHandlers }))
          : null,
      ),
    ),
  )
}

/** 辅助栏：目录 / 反链 / 属性 Tab。 */
function Aside(props: { doc: ReturnType<typeof useNoteDocument>; scroller: HTMLElement | null; snap: ReturnType<typeof getSnapshot> }): React.ReactElement {
  const { doc, scroller, snap } = props
  const tabs: Array<{ key: typeof snap.asideTab; label: string }> = [
    { key: 'outline', label: '目录' },
    { key: 'backlinks', label: '反向链接' },
    { key: 'properties', label: '属性' },
  ]
  return React.createElement('aside', { className: 'obw-aside' },
    React.createElement('div', { className: 'obw-aside-tabs' },
      tabs.map((t) => React.createElement('button', {
        key: t.key,
        type: 'button',
        className: 'obw-aside-tab' + (snap.asideTab === t.key ? ' obw-aside-tab-active' : ''),
        onClick: () => setAsideTab(t.key),
      }, t.label)),
      React.createElement('button', { type: 'button', className: 'obw-aside-close', title: '收起辅助栏', onClick: () => toggleAside(false) }, '×'),
    ),
    React.createElement('div', { className: 'obw-aside-body' },
      snap.asideTab === 'outline' && React.createElement(OutlinePanel, { doc, scroller }),
      snap.asideTab === 'backlinks' && React.createElement(BacklinksPanel, { doc }),
      snap.asideTab === 'properties' && React.createElement(PropertiesTab, { doc }),
    ),
  )
}

/**
 * DocumentWorkspace 根组件：由 Workbench 右侧渲染。
 */
export function DocumentWorkspace(): React.ReactElement {
  const doc = useNoteDocument()
  const snap = useSyncExternalStore(subscribe, getSnapshot)
  const [dragW, setDragW] = useState<number | null>(null)
  const containerRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!snap.focused) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') import('../store.js').then((m) => m.setFocused(false))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [snap.focused])

  // 拖拽调宽
  useEffect(() => {
    if (dragW == null) return
    const onMove = (e: MouseEvent): void => {
      const w = window.innerWidth - e.clientX
      setRightWidth(w)
    }
    const onUp = (): void => { setDragW(null); document.body.style.userSelect = '' }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    return () => { window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp) }
  }, [dragW])

  const width = snap.rightWidth
  const mode = snap.docMode

  const body = mode === 'edit'
    ? React.createElement(EditCanvas, { doc })
    : mode === 'split'
      ? React.createElement(SplitCanvas, { doc })
      : React.createElement(ReadingCanvas, { doc })

  const workspace = React.createElement('div', {
    ref: containerRef,
    className: 'obw-doc' + (snap.focused ? ' obw-doc-focus' : ''),
    style: snap.focused ? {} : { width },
  },
    React.createElement(DocumentHeader, { doc, snap }),
    React.createElement('div', { className: 'obw-doc-body' },
      React.createElement('div', { className: 'obw-doc-main' }, body),
      snap.asideOpen && React.createElement(Aside, { doc, scroller: containerRef.current?.querySelector?.('.obw-canvas') as HTMLElement | null, snap }),
    ),
    React.createElement('div', {
      className: 'obw-doc-resize',
      onMouseDown: (e) => { e.preventDefault(); setDragW(width); document.body.style.userSelect = 'none' },
    }),
  )

  if (snap.focused) return workspace
  return workspace
}

/** 供 Reader 旧入口兼容的别名（Gate 2 后 Reader 由 DocumentWorkspace 取代）。 */
export const ReaderView = DocumentWorkspace
