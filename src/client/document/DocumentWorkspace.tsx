/**
 * DocumentWorkspace：文档工作区（Gate 2—5）。
 * - Docked：内嵌在右侧工作区，可拖拽调宽；Focus：全屏悬浮文档画布，Esc 退出。
 * - 顶部文档栏 + 正文画布 +（可选）右侧辅助栏（目录/反链/属性）。
 * - view / edit / split 三模式由 store.docMode 驱动；编辑区使用 CodeMirror 6。
 * - 阅读/编辑选区共用浮动 AI 工具栏；Proposal 以紧凑审查面板显示。
 */
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useSyncExternalStore } from 'react'
import { getSnapshot, subscribe, setRightWidth, setAsideTab, toggleAside, setFocused, clearAiRequestStatus, setSelectionText } from '../store.js'
import { useNoteDocument, computeDiff } from './useNoteDocument.js'
import { DocumentHeader } from './DocumentHeader.js'
import { OutlinePanel } from './OutlinePanel.js'
import { BacklinksPanel } from './BacklinksPanel.js'
import { PropertiesTab } from './PropertiesTab.js'
import { MarkdownReadingView } from './MarkdownReadingView.js'
import MarkdownEditor, { MarkdownEditorHandle } from './MarkdownEditor.js'
import { AiSelectionToolbar } from './AiSelectionToolbar.js'
import type { ToolbarBounds, ToolbarRect } from './AiSelectionToolbar.js'
import type { ProposalView } from '../api.js'
import { cancelAiAction } from '../api.js'
import { useReadingSelection } from './useReadingSelection.js'
import type { ReadingSelectionController, ReadingSelectionSnapshot } from './useReadingSelection.js'
import { DeepSeekWhale } from '../brand/DeepSeekWhale.js'

/** 画布最大宽度（阅读舒适度）。 */
const CANVAS_MAX = 820

export type SelectionAnchor = {
  text: string
  line: number
  rect: ToolbarRect
  source: 'reading' | 'editing' | 'split'
}

type SelectionGeometry = Omit<SelectionAnchor, 'source'>

/** 阅读画布：正文居中 + 滚动 + 标题锚点；原生选区由独立控制器管理。 */
function ReadingCanvas(props: {
  doc: ReturnType<typeof useNoteDocument>
  onSelection(anchor: SelectionGeometry | null): void
  onController?(controller: ReadingSelectionController | null): void
}): React.ReactElement {
  const { doc } = props
  const canvasRef = useRef<HTMLDivElement | null>(null)
  const onNativeSelectionChange = useCallback((next: ReadingSelectionSnapshot | null): void => {
    props.onSelection(next ? {
      text: next.text,
      line: next.line,
      rect: next.anchorRect,
    } : null)
  }, [props.onSelection])
  const selection = useReadingSelection({
    raw: doc.raw,
    canvasRef,
    onController: props.onController,
    onChange: onNativeSelectionChange,
  })

  return React.createElement('div', {
    className: 'obw-canvas',
    ref: (el: HTMLDivElement | null) => {
      canvasRef.current = el
      doc.scrollRef.current = el
    },
    onPointerDown: selection.onPointerDown,
    onPointerUp: selection.onPointerUp,
    onScroll: selection.onScroll,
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

/** 编辑画布：CodeMirror 选区回传给 Workspace 顶层工具栏。 */
function EditCanvas(props: { doc: ReturnType<typeof useNoteDocument>; editorHandle: React.RefObject<MarkdownEditorHandle | null>; selectionAnchor: SelectionAnchor | null; onSelection(anchor: SelectionGeometry | null): void }): React.ReactElement {
  const { doc, editorHandle } = props
  const selectionRef = useRef<SelectionGeometry | null>(null)

  useEffect(() => {
    if (!props.selectionAnchor || props.selectionAnchor.source !== 'editing') selectionRef.current = null
  }, [props.selectionAnchor])

  const clearSelection = useCallback((): void => {
    selectionRef.current = null
    props.onSelection(null)
  }, [props.onSelection])

  const captureEditorSelection = useCallback((start: number, end: number): void => {
    const current = editorHandle.current?.getSelection()
    const actualStart = current?.from ?? start
    const actualEnd = current?.to ?? end
    const text = current?.text ?? doc.draft.slice(actualStart, actualEnd)
    doc.setEditorSelection(actualStart, actualEnd)
    if (actualEnd <= actualStart || !text.trim()) {
      clearSelection()
      return
    }
    window.requestAnimationFrame(() => {
      const rect = editorHandle.current?.getSelectionRect()
      if (!rect) return
      const next = { text, line: doc.draft.slice(0, actualStart).split('\n').length, rect }
      selectionRef.current = next
      doc.setSelectionTextExternal(text)
      props.onSelection(next)
    })
  }, [doc, editorHandle, clearSelection, props.onSelection])

  const refreshEditorToolbarPosition = useCallback((): void => {
    if (!selectionRef.current) return
    const rect = editorHandle.current?.getSelectionRect()
    if (rect) {
      selectionRef.current = { ...selectionRef.current, rect }
      props.onSelection(selectionRef.current)
    }
  }, [editorHandle, props.onSelection])

  useEffect(() => {
    window.addEventListener('resize', refreshEditorToolbarPosition)
    return () => window.removeEventListener('resize', refreshEditorToolbarPosition)
  }, [refreshEditorToolbarPosition])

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
    React.createElement(MarkdownEditor, {
      ref: editorHandle,
      value: doc.draft,
      onChange: doc.setDraft,
      onSelectionChange: captureEditorSelection,
      onScroll: refreshEditorToolbarPosition,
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

/**
 * 紧凑 Proposal 审查：默认只显示统一 Diff，原文/建议文本收入 details，避免三个大 pre 堆叠。
 * 接受路径仍由 Host 以 expectedHash 二次校验并原子写盘。
 */
function ProposalCard(props: { p: ProposalView; accepted: boolean; onAccept(): void; onReject(): void; onRegen(): void }): React.ReactElement {
  const { p, accepted } = props
  const diff = computeDiff(p.oldText, p.newText)
  const deleted = diff.filter((line) => line.kind === 'del').length
  const added = diff.filter((line) => line.kind === 'add').length
  const visibleDiff = diff.slice(0, 120)
  return React.createElement('article', {
    key: p.proposalId,
    className: 'obw-proposal obw-proposal-compact',
    'data-proposal-id': p.proposalId,
    'aria-label': 'AI 修改建议：' + (p.reason || '修改'),
  },
    React.createElement('div', { className: 'obw-proposal-head' },
      React.createElement('div', { className: 'obw-proposal-title' },
        React.createElement(DeepSeekWhale, { size: 15, className: 'obw-proposal-icon' }),
        React.createElement('span', { className: 'obw-proposal-reason' }, 'AI 修改建议 · ' + (p.reason || '修改')),
      ),
      React.createElement('div', { className: 'obw-proposal-meta' },
        React.createElement('span', { className: 'obw-proposal-count obw-proposal-count-del' }, '−' + deleted),
        React.createElement('span', { className: 'obw-proposal-count obw-proposal-count-add' }, '+' + added),
        React.createElement('span', { className: 'obw-muted' }, new Date(p.createdAt).toLocaleTimeString()),
      ),
    ),
    React.createElement('div', { className: 'obw-proposal-summary' }, '变更预览', React.createElement('span', { className: 'obw-muted' }, '仅接受后写入磁盘')),
    React.createElement('div', { className: 'obw-diff obw-proposal-diff', role: 'document', 'aria-label': 'Proposal Diff' },
      visibleDiff.map((line, i) => React.createElement('div', {
        key: i,
        className: 'obw-diff-line obw-diff-' + line.kind,
        'data-diff-kind': line.kind,
      }, (line.kind === 'del' ? '− ' : line.kind === 'add' ? '+ ' : '  ') + (line.text || ' '))),
      diff.length > visibleDiff.length && React.createElement('div', { className: 'obw-proposal-truncated' }, '… 还有 ' + (diff.length - visibleDiff.length) + ' 行未显示'),
    ),
    React.createElement('details', { className: 'obw-proposal-details' },
      React.createElement('summary', {}, '查看原文与建议文本'),
      React.createElement('div', { className: 'obw-proposal-columns' },
        React.createElement('div', { className: 'obw-proposal-block' },
          React.createElement('div', { className: 'obw-proposal-label' }, '原文'),
          React.createElement('pre', { className: 'obw-proposal-pre obw-proposal-old' }, p.oldText.slice(0, 4000)),
        ),
        React.createElement('div', { className: 'obw-proposal-block' },
          React.createElement('div', { className: 'obw-proposal-label' }, '建议文本'),
          React.createElement('pre', { className: 'obw-proposal-pre obw-proposal-new' }, p.newText.slice(0, 4000)),
        ),
      ),
    ),
    React.createElement('div', { className: 'obw-proposal-actions' },
      React.createElement('button', { className: 'obw-tb-btn obw-tb-btn-text obw-proposal-action-accept', disabled: accepted, 'data-proposal-action': 'accept', title: '接受：Host 再次校验 expectedHash 后原子写盘', onClick: props.onAccept }, accepted ? '应用中…' : '接受'),
      React.createElement('button', { className: 'obw-tb-btn obw-tb-btn-text obw-proposal-action-reject', 'data-proposal-action': 'reject', onClick: props.onReject }, '拒绝'),
      React.createElement('button', { className: 'obw-tb-btn obw-tb-btn-text obw-proposal-action-regenerate', 'data-proposal-action': 'regenerate', onClick: props.onRegen }, '重新生成'),
    ),
  )
}

function ProposalStack(props: { doc: ReturnType<typeof useNoteDocument> }): React.ReactElement | null {
  const { doc } = props
  if (!doc.proposals.length) return null
  return React.createElement('section', { className: 'obw-proposals', 'aria-label': '待审查的 AI 建议' },
    React.createElement('div', { className: 'obw-proposals-head' },
      React.createElement('span', {}, '待审查建议'),
      React.createElement('span', { className: 'obw-muted' }, doc.proposals.length + ' 条 · 磁盘尚未修改'),
    ),
    doc.proposals.map((p) => React.createElement(ProposalCard, {
      key: p.proposalId,
      p,
      accepted: doc.acceptingId === p.proposalId,
      onAccept: () => doc.doAccept(p),
      onReject: () => doc.doReject(p),
      onRegen: () => doc.doRegenerate(p),
    })),
  )
}

/** 分屏：左侧源码 + 右侧实时预览（输入节流 300ms），共享 Workspace 编辑器 ref。 */
function SplitCanvas(props: { doc: ReturnType<typeof useNoteDocument>; editorHandle: React.RefObject<MarkdownEditorHandle | null>; selectionAnchor: SelectionAnchor | null; onSelection(anchor: SelectionGeometry | null): void }): React.ReactElement {
  const { doc, editorHandle } = props
  const [preview, setPreview] = useState(doc.draft)
  const previewTimer = useRef<number | null>(null)
  const selectionRef = useRef<SelectionGeometry | null>(null)

  useEffect(() => {
    if (!props.selectionAnchor || props.selectionAnchor.source !== 'split') selectionRef.current = null
  }, [props.selectionAnchor])
  const srcScrollRef = useRef<HTMLDivElement | null>(null)
  const prevScrollRef = useRef<HTMLDivElement | null>(null)
  const syncing = useRef(false)

  const clearSelection = useCallback((): void => {
    selectionRef.current = null
    props.onSelection(null)
  }, [props.onSelection])

  const captureEditorSelection = useCallback((start: number, end: number): void => {
    doc.setEditorSelection(start, end)
    if (end <= start) {
      clearSelection()
      return
    }
    const text = doc.draft.slice(start, end)
    if (!text.trim()) {
      clearSelection()
      return
    }
    window.requestAnimationFrame(() => {
      const rect = editorHandle.current?.getSelectionRect()
      if (!rect) return
      const next = { text, line: doc.draft.slice(0, start).split('\n').length, rect }
      selectionRef.current = next
      doc.setSelectionTextExternal(text)
      props.onSelection(next)
    })
  }, [doc, editorHandle, clearSelection, props.onSelection])

  const refreshEditorToolbarPosition = useCallback((): void => {
    if (!selectionRef.current) return
    const rect = editorHandle.current?.getSelectionRect()
    if (rect) {
      selectionRef.current = { ...selectionRef.current, rect }
      props.onSelection(selectionRef.current)
    }
  }, [editorHandle, props.onSelection])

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
      React.createElement('div', { ref: srcScrollRef, className: 'obw-split-scroll', onScroll: onSourceScroll },
        React.createElement(MarkdownEditor, {
          ref: editorHandle,
          value: doc.draft,
          onChange: doc.setDraft,
          onSelectionChange: captureEditorSelection,
          className: 'obw-cm-split',
          onScroll: (ratio) => {
            refreshEditorToolbarPosition()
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
        className: 'obw-aside-tab',
        'aria-pressed': snap.asideTab === t.key,
        onClick: () => setAsideTab(t.key),
      }, t.label)),
      React.createElement('button', { type: 'button', className: 'obw-aside-close', title: '收起辅助栏', 'aria-label': '收起辅助栏', onClick: () => toggleAside(false) }, '×'),
    ),
    React.createElement('div', { className: 'obw-aside-body' },
      snap.asideTab === 'outline' && React.createElement(OutlinePanel, { doc, scroller }),
      snap.asideTab === 'backlinks' && React.createElement(BacklinksPanel, { doc }),
      snap.asideTab === 'properties' && React.createElement(PropertiesTab, { doc }),
    ),
  )
}

/** Compact, document-local status for a queued AI request; technical details stay collapsed. */
function AiRequestStatusCard(props: { status: ReturnType<typeof getSnapshot>['aiRequestStatus']; sessionId: string }): React.ReactElement | null {
  const status = props.status
  if (!status) return null
  const envelope = status.envelope
  const phaseLabel = status.phase === 'queued' ? '等待注入上下文' : status.phase === 'cancelled' ? '已取消' : '已准备发送'
  return React.createElement('section', {
    className: 'obw-ai-request-status',
    'data-obw-ai-request-status': status.phase,
    'aria-label': 'AI 编辑请求状态',
  },
    React.createElement('div', { className: 'obw-ai-request-summary' },
      React.createElement(DeepSeekWhale, { size: 14, thinking: status.phase === 'queued', className: 'obw-ai-request-icon' }),
      React.createElement('span', { className: 'obw-ai-request-label' }, envelope.operation + ' · ' + phaseLabel),
      React.createElement('span', { className: 'obw-ai-request-count' }, Array.from(envelope.selection).length + ' 字'),
      status.phase !== 'cancelled' && React.createElement('button', {
        type: 'button',
        className: 'obw-ai-request-cancel',
        onClick: () => {
          if (props.sessionId) void cancelAiAction(props.sessionId, envelope.requestId).catch(() => {})
          clearAiRequestStatus()
        },
      }, '取消'),
    ),
    React.createElement('details', { className: 'obw-ai-request-details' },
      React.createElement('summary', null, '查看发送内容'),
      React.createElement('div', { className: 'obw-ai-request-visible' },
        React.createElement('span', { className: 'obw-ai-request-detail-label' }, '用户意图'),
        React.createElement('span', null, envelope.visibleText),
      ),
      React.createElement('dl', { className: 'obw-ai-request-technical' },
        React.createElement('div', null, React.createElement('dt', null, '请求'), React.createElement('dd', null, envelope.requestId)),
        React.createElement('div', null, React.createElement('dt', null, '位置'), React.createElement('dd', null, envelope.path + ' · 第 ' + envelope.line + ' 行')), 
        React.createElement('div', null, React.createElement('dt', null, '校验'), React.createElement('dd', null, envelope.expectedHash)),
      ),
      React.createElement('pre', { className: 'obw-ai-request-selection' }, envelope.selection),
    ),
  )
}

/** DocumentWorkspace 根组件：由 Workbench 右侧渲染。 */
export function DocumentWorkspace(): React.ReactElement {
  const doc = useNoteDocument()
  const snap = useSyncExternalStore(subscribe, getSnapshot)
  const [dragW, setDragW] = useState<number | null>(null)
  const [selectionAnchor, setSelectionAnchor] = useState<SelectionAnchor | null>(null)
  const editorHandle = useRef<MarkdownEditorHandle | null>(null)
  const containerRef = useRef<HTMLDivElement | null>(null)
  const readingSelectionControllerRef = useRef<ReadingSelectionController | null>(null)

  const onReadingSelectionController = useCallback((controller: ReadingSelectionController | null): void => {
    readingSelectionControllerRef.current = controller
  }, [])

  const onReadingSelection = useCallback((anchor: SelectionGeometry | null): void => {
    setSelectionText(anchor?.text ?? '', anchor?.line)
    setSelectionAnchor(anchor ? { ...anchor, source: 'reading' } : null)
  }, [])
  const onEditingSelection = useCallback((anchor: SelectionGeometry | null): void => {
    setSelectionText(anchor?.text ?? '', anchor?.line)
    setSelectionAnchor(anchor ? { ...anchor, source: 'editing' } : null)
  }, [])
  const onSplitSelection = useCallback((anchor: SelectionGeometry | null): void => {
    setSelectionText(anchor?.text ?? '', anchor?.line)
    setSelectionAnchor(anchor ? { ...anchor, source: 'split' } : null)
  }, [])

  useEffect(() => {
    if (!snap.focused) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setFocused(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [snap.focused])

  // 模式/笔记切换时关闭旧选区，避免把旧文本提交到新笔记。
  useEffect(() => {
    readingSelectionControllerRef.current?.clear()
    setSelectionText('')
    setSelectionAnchor(null)
  }, [snap.docMode, snap.openNote?.vaultId, snap.openNote?.relPath])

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
    ? React.createElement(EditCanvas, { doc, editorHandle, selectionAnchor, onSelection: onEditingSelection })
    : mode === 'split'
      ? React.createElement(SplitCanvas, { doc, editorHandle, selectionAnchor, onSelection: onSplitSelection })
      : React.createElement(ReadingCanvas, { doc, onSelection: onReadingSelection, onController: onReadingSelectionController })
  const bodyRect = containerRef.current?.querySelector('.obw-doc-body')?.getBoundingClientRect()
  const toolbarBounds: ToolbarBounds | undefined = bodyRect ? {
    top: bodyRect.top + 6,
    left: bodyRect.left + 6,
    right: bodyRect.right - 6,
    bottom: bodyRect.bottom - 6,
  } : undefined

  return React.createElement('div', {
    ref: containerRef,
    className: 'obw-doc' + (snap.focused ? ' obw-doc-focus' : ''),
    style: snap.focused ? {} : { width },
  },
    React.createElement(DocumentHeader, { doc, snap }),
    React.createElement(AiRequestStatusCard, { status: snap.aiRequestStatus, sessionId: snap.activeSessionId }),
    React.createElement(ProposalStack, { doc }),
    selectionAnchor && React.createElement(AiSelectionToolbar, {
      selection: selectionAnchor.text,
      rect: selectionAnchor.rect,
       bounds: toolbarBounds,
      dirty: doc.dirty,
      source: selectionAnchor.source,
      onAction: (operation) => doc.runAiOnSelection(operation, selectionAnchor.text, selectionAnchor.line),
      onCustom: (instruction) => doc.runAiOnSelection('自定义', selectionAnchor.text, selectionAnchor.line, instruction),
      onClose: () => { readingSelectionControllerRef.current?.dismiss(); setSelectionAnchor(null) },
    }),
    doc.toast && React.createElement('div', { className: 'obw-toast', role: 'status', 'aria-live': 'polite' }, doc.toast),
     React.createElement('div', { className: 'obw-doc-body' },
      React.createElement('div', { className: 'obw-doc-main' }, body),
      snap.asideOpen && React.createElement(Aside, { doc, scroller: containerRef.current?.querySelector?.('.obw-canvas') as HTMLElement | null, snap }),
    ),
    React.createElement('div', {
      className: 'obw-doc-resize',
      onMouseDown: (e) => { e.preventDefault(); setDragW(width); document.body.style.userSelect = 'none' },
    }),
  )
}

/** 供 Reader 旧入口兼容的别名（Gate 2 后 Reader 由 DocumentWorkspace 取代）。 */
export const ReaderView = DocumentWorkspace
