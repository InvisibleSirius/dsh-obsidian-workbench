/**
 * useNoteDocument：将「当前打开的笔记」的完整文档逻辑收敛为一个 hook。
 * 包括：note 加载 / 外部修改轮询 / 保存与冲突 / AI 选区操作 / Proposal 轮询与接受拒绝重新生成 /
 * 撤销 AI / 反链加载 / Outline 与标题定位 / markdown 渲染回调。
 * 视图（Header/Canvas/Editor/Aside）由 DocumentWorkspace 组合本 hook 的返回值渲染。
 */
import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react'
import { useSyncExternalStore } from 'react'
import { apiGet, noteRawUrl, fileStateUrl, saveNote, fetchAttachment, enc, proposalsUrl, acceptProposal, rejectProposal, undoLastAiEdit, undoAiUrl } from '../api.js'
import type { NoteRawData, ProposalView, UndoState } from '../api.js'
import { getSnapshot, subscribe, toggleRight, readerBack, readerForward, setSelectionText, queueAskWithContext, setPendingAiAction, openNoteInReader, compareWithPrevious } from '../store.js'
import { createAiRequestEnvelope } from '../ai-request.js'
import { buildAskNoteCommand, buildAskHeadingCommand, buildAskSelectionCommand, headingRanges, headingRangeForLine } from '../ask-command.js'
import type { HeadingRange } from '../ask-command.js'
import type { RenderHandlers } from '../markdown/renderer.js'
import { buildTargetCandidates } from './target.js'

export interface BacklinkView {
  path: string
  display: string
  heading?: string
  line: number
  kind: string
  citation: string
}

export interface DiffLine {
  kind: 'same' | 'del' | 'add'
  text: string
}

export const AI_OPERATIONS = ['询问', '改写', '精简', '扩写', '学术化', '解释', '提取要点', '补充论证', '检查逻辑', '自定义指令'] as const

export function normalizeDraft(content: string): string {
  return content.replace(/\r\n/g, '\n')
}
export function restoreEol(normalized: string, eol: 'crlf' | 'lf'): string {
  return eol === 'crlf' ? normalized.split('\n').join('\r\n') : normalized
}

/** 轻量三段式行 Diff。 */
export function computeDiff(oldText: string, newText: string): DiffLine[] {
  const a = oldText.split('\n')
  const b = newText.split('\n')
  let prefix = 0
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix += 1
  let suffix = 0
  while (suffix < a.length - prefix && suffix < b.length - prefix && a[a.length - 1 - suffix] === b[b.length - 1 - suffix]) suffix += 1
  const out: DiffLine[] = []
  for (let i = 0; i < prefix; i += 1) out.push({ kind: 'same', text: a[i] })
  for (let i = prefix; i < a.length - suffix; i += 1) out.push({ kind: 'del', text: a[i] })
  for (let i = prefix; i < b.length - suffix; i += 1) out.push({ kind: 'add', text: b[i] })
  for (let i = a.length - suffix; i < a.length; i += 1) out.push({ kind: 'same', text: a[i] })
  return out
}

export function openInObsidian(vaultName: string, relPath: string): void {
  const uri = 'obsidian://open?vault=' + encodeURIComponent(vaultName) + '&file=' + encodeURIComponent(relPath)
  window.location.href = uri
}

export interface NoteDocument {
  snap: ReturnType<typeof getSnapshot>
  openNote: NonNullable<ReturnType<typeof getSnapshot>['openNote']> | null
  raw: NoteRawData | null
  draft: string
  dirty: boolean
  saving: boolean
  conflict: { currentHash: string; currentContent: string } | null
  external: boolean
  err: string
  loading: boolean
  backlinks: BacklinkView[]
  toast: string
  selStart: number
  selEnd: number
  customOp: string
  proposals: ProposalView[]
  undoState: UndoState
  acceptingId: string
  canEdit: boolean
  hasSelection: boolean
  scrollRef: React.RefObject<HTMLDivElement | null>
  editorRef: React.RefObject<HTMLTextAreaElement | null>
  renderHandlers: RenderHandlers
  showToast(msg: string): void
  setSelectionTextExternal(text: string): void
  setDraft(v: string): void
  setDirty(v: boolean): void
  setEditorSelection(start: number, end: number): void
  onEditorSelect(e: { target: { selectionStart: number; selectionEnd: number; value?: string } }): void
  selectedText(): string
  selectionLine(): number
  doSave(): void
  forceOverwrite(): void
  reloadFromDisk(acceptExternal: boolean): void
  setExternal(v: boolean): void
  setConflict(v: { currentHash: string; currentContent: string } | null): void
  doUndo(): void
  doRedo(): void
  currentHeadingRange(): HeadingRange | undefined
  onSelectText(): void
  addFullNote(): void
  askNote(): void
  askHeading(range?: HeadingRange): void
  copyLocator(): void
  askSelection(): void
  runAiOperation(operation: string): void
  runCustom(): void
  runAiOnSelection(operation: string, text: string, line: number, customInstruction?: string): void
  setCustomOp(v: string): void
  doAccept(p: ProposalView): void
  doReject(p: ProposalView): void
  doRegenerate(p: ProposalView): void
  doUndoAi(): void
}

export function useNoteDocument(): NoteDocument {
  const snap = useSyncExternalStore(subscribe, getSnapshot)
  const openNote = snap.openNote
  const [raw, setRaw] = useState<NoteRawData | null>(null)
  const [draft, setDraft] = useState('')
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [conflict, setConflict] = useState<{ currentHash: string; currentContent: string } | null>(null)
  const [external, setExternal] = useState(false)
  const [err, setErr] = useState('')
  const [loading, setLoading] = useState(false)
  const [backlinks, setBacklinks] = useState<BacklinkView[]>([])
  const [toast, setToast] = useState('')
  const [selStart, setSelStart] = useState(0)
  const [selEnd, setSelEnd] = useState(0)
  const [customOp, setCustomOp] = useState('')
  const [proposals, setProposals] = useState<ProposalView[]>([])
  const [undoState, setUndoState] = useState<UndoState>({ available: false })
  const [acceptingId, setAcceptingId] = useState('')
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const editorRef = useRef<HTMLTextAreaElement | null>(null)
  const toastTimer = useRef<number | null>(null)

  const showToast = useCallback((text: string): void => {
    setToast(text)
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => {
      toastTimer.current = null
      setToast('')
    }, 3000)
  }, [])

  const vault = (snap.state?.vaults ?? []).find((v) => v.id === openNote?.vaultId)
  const canEdit = !!openNote && !!raw && (snap.state?.writeMode ?? 'off') === 'ask' && vault?.allowWrite === true && /\.md$/i.test(openNote.relPath)
  const hasSelection = selEnd > selStart && selEnd <= draft.length

  // 打开笔记时加载
  useEffect(() => {
    if (!openNote) return
    setLoading(true)
    setErr('')
    setDirty(false)
    setConflict(null)
    setExternal(false)
    setDraft('')
    setRaw(null)
    setBacklinks([])
    setProposals([])
    setSelStart(0)
    setSelEnd(0)
    setSelectionText('')
    void apiGet(noteRawUrl(openNote.vaultId, openNote.relPath)).then((d) => {
      setLoading(false)
      if (d && d.ok) {
        setRaw(d as NoteRawData)
        setDraft(normalizeDraft((d as NoteRawData).content))
      } else {
        setErr((d && d.message) || '读取失败')
      }
    }).catch((e) => {
      setLoading(false)
      setErr(String((e as Error)?.message ?? e))
    })
    void apiGet('/obsidian-workbench/backlinks' + enc({ vault: openNote.vaultId, path: openNote.relPath })).then((d) => {
      if (d && d.ok) setBacklinks(Array.isArray(d.links) ? d.links : [])
    }).catch(() => {})
  }, [openNote?.vaultId, openNote?.relPath, openNote?.heading])

  // 定位 heading
  useEffect(() => {
    if (!openNote?.heading || !raw) return
    const anchor = raw.outline.find((h) => h.anchor === openNote.heading || h.text === openNote.heading)?.anchor
    if (!anchor) return
    const timer = window.setTimeout(() => {
      const el = scrollRef.current?.querySelector('[data-anchor="' + CSS.escape(anchor) + '"]')
      el?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }, 300)
    return () => window.clearTimeout(timer)
  }, [raw, openNote?.heading])

  // 外部修改轮询（4s）
  useEffect(() => {
    if (!raw) return
    const timer = window.setInterval(() => {
      void apiGet(fileStateUrl(raw.vaultId, raw.relPath)).then((d) => {
        if (!d || !d.ok) return
        if (d.contentHash === raw.contentHash) return
        const mode = getSnapshot().docMode
        if (mode === 'view') {
          void apiGet(noteRawUrl(raw.vaultId, raw.relPath)).then((fresh) => {
            if (fresh && fresh.ok) {
              setRaw(fresh as NoteRawData)
              setDraft(normalizeDraft((fresh as NoteRawData).content))
            }
          }).catch(() => {})
        } else {
          setExternal(true)
        }
      }).catch(() => {})
    }, 4000)
    return () => window.clearInterval(timer)
  }, [raw?.vaultId, raw?.relPath, raw?.contentHash])

  // Proposal 轮询（2s）
  useEffect(() => {
    if (!snap.activeSessionId || !openNote || !raw) return
    let cancelled = false
    const tick = (): void => {
      void apiGet(proposalsUrl(snap.activeSessionId, raw.relPath, raw.vaultId)).then((d) => {
        if (cancelled) return
        if (d && d.ok && Array.isArray(d.proposals)) setProposals(d.proposals as ProposalView[])
      }).catch(() => {})
    }
    tick()
    const timer = window.setInterval(tick, 2000)
    return () => { cancelled = true; window.clearInterval(timer) }
  }, [snap.activeSessionId, openNote?.vaultId, openNote?.relPath, raw?.contentHash])

  // 撤销状态轮询（3s）
  useEffect(() => {
    if (!snap.activeSessionId) return
    let cancelled = false
    const tick = (): void => {
      void apiGet(undoAiUrl(snap.activeSessionId)).then((d) => {
        if (cancelled) return
        if (d && typeof d.available === 'boolean') {
          setUndoState({ available: d.available, path: d.path, appliedAt: d.appliedAt })
        }
      }).catch(() => {})
    }
    tick()
    const timer = window.setInterval(tick, 3000)
    return () => { cancelled = true; window.clearInterval(timer) }
  }, [snap.activeSessionId, raw?.contentHash])

  const reloadFromDisk = useCallback((acceptExternal: boolean): void => {
    if (!raw) return
    const mode = getSnapshot().docMode
    if (mode === 'edit' && dirty && !acceptExternal) {
      showToast('有未保存修改：请先保存或取消修改。')
      return
    }
    void apiGet(noteRawUrl(raw.vaultId, raw.relPath)).then((d) => {
      if (d && d.ok) {
        setRaw(d as NoteRawData)
        setDraft(normalizeDraft((d as NoteRawData).content))
        setDirty(false)
        setConflict(null)
        setExternal(false)
        showToast('已重新加载磁盘内容。')
      } else {
        showToast('重新加载失败：' + ((d && d.message) || '读取失败'))
      }
    }).catch((e) => showToast(String((e as Error)?.message ?? e)))
  }, [raw, dirty, showToast])

  const doSave = useCallback((): void => {
    if (!raw || !canEdit) return
    const content = restoreEol(draft, raw.eol)
    setSaving(true)
    void saveNote(raw.vaultId, raw.relPath, content, raw.contentHash).then((res) => {
      setSaving(false)
      if (res.ok) {
        setRaw({ ...raw, content, contentHash: res.contentHash ?? raw.contentHash, mtime: res.mtime ?? raw.mtime, size: res.bytes ?? raw.size })
        setDirty(false)
        setConflict(null)
        setExternal(false)
        showToast('已保存' + (res.backupPath ? '（已生成备份）' : ''))
      } else if (res.code === 'conflict') {
        setConflict({ currentHash: res.currentHash ?? '', currentContent: res.currentContent ?? '' })
        showToast('保存冲突：文件已被外部修改，未覆盖。')
      } else {
        showToast('保存失败：' + (res.message || res.code || '未知错误'))
      }
    }).catch((e) => {
      setSaving(false)
      showToast(String((e as Error)?.message ?? e))
    })
  }, [raw, canEdit, draft, showToast])

  const forceOverwrite = useCallback((): void => {
    if (!raw || !conflict) return
    const content = restoreEol(draft, raw.eol)
    setSaving(true)
    void saveNote(raw.vaultId, raw.relPath, content, conflict.currentHash).then((res) => {
      setSaving(false)
      if (res.ok) {
        setRaw({ ...raw, content, contentHash: res.contentHash ?? raw.contentHash, mtime: res.mtime ?? raw.mtime, size: res.bytes ?? raw.size })
        setDirty(false)
        setConflict(null)
        showToast('已按你的内容覆盖保存。')
      } else {
        showToast('覆盖保存失败：' + (res.message || res.code || '未知错误'))
      }
    }).catch((e) => {
      setSaving(false)
      showToast(String((e as Error)?.message ?? e))
    })
  }, [raw, conflict, draft, showToast])

  const currentHeadingRange = useCallback((): HeadingRange | undefined => {
    if (!raw) return undefined
    const total = raw.totalLines > 0 ? raw.totalLines : raw.content.split('\n').length
    const ranges = headingRanges(raw.outline, total)
    if (!ranges.length) return undefined
    let line = 0
    const scroller = scrollRef.current
    if (scroller && scroller.scrollHeight > scroller.clientHeight) {
      const ratio = scroller.scrollTop / (scroller.scrollHeight - scroller.clientHeight)
      line = Math.max(1, Math.round(ratio * total))
    } else {
      const selection = window.getSelection()
      const selected = selection ? selection.toString() : ''
      if (selected) {
        const idx = raw.content.indexOf(selected)
        if (idx >= 0) line = raw.content.slice(0, idx).split('\n').length
      }
    }
    return headingRangeForLine(raw.outline, total, line)
  }, [raw])

  const onSelectText = useCallback((): void => {
    const selection = window.getSelection()
    const selected = selection ? selection.toString().trim() : ''
    if (!selected || !raw) {
      if (!selected) showToast('未选中文本：先选中一段文字。')
      return
    }
    const idx = raw.content.indexOf(selected.slice(0, 40))
    let line = 1
    if (idx >= 0) line = raw.content.slice(0, idx).split('\n').length
    setSelectionText(selected)
    queueAskWithContext(buildAskSelectionCommand(raw, selected, line))
    showToast('已准备“询问选中文本”：选中文本已加入上下文，请在输入框补充问题后发送。')
  }, [raw, showToast])

  const addFullNote = useCallback((): void => {
    if (!raw) return
    queueAskWithContext({
      question: '',
      withSelection: false,
      contextItems: [{ path: raw.relPath }],
      contextLabel: raw.relPath,
    })
    showToast('已把整篇笔记加入上下文。')
  }, [raw, showToast])

  const askNote = useCallback((): void => {
    if (!raw) return
    queueAskWithContext(buildAskNoteCommand(raw))
    showToast('已准备“询问当前笔记”：整篇笔记已加入上下文，请在输入框补充问题后发送。')
  }, [raw, showToast])

  const askHeading = useCallback((range?: HeadingRange): void => {
    if (!raw) return
    const r = range ?? currentHeadingRange()
    if (!r) {
      showToast('本笔记没有标题，无法执行“询问当前标题”。')
      return
    }
    queueAskWithContext(buildAskHeadingCommand(raw, r))
    showToast('已准备“询问当前标题”：标题「' + r.heading.text + '」范围已加入上下文，请在输入框补充问题后发送。')
  }, [raw, currentHeadingRange, showToast])

  const copyLocator = useCallback((): void => {
    if (!raw) return
    void navigator.clipboard.writeText(raw.citation).then(() => showToast('已复制来源定位：' + raw.citation)).catch(() => showToast('复制失败：' + raw.citation))
  }, [raw, showToast])

  const doUndo = useCallback((): void => {
    editorRef.current?.focus()
    try { document.execCommand('undo') } catch { /* 忽略 */ }
  }, [])
  const doRedo = useCallback((): void => {
    editorRef.current?.focus()
    try { document.execCommand('redo') } catch { /* 忽略 */ }
  }, [])

  const selectionLine = (): number => draft.slice(0, selStart).split('\n').length
  const selectedText = (): string => draft.slice(selStart, selEnd)

  const onEditorSelect = (e: { target: { selectionStart: number; selectionEnd: number; value?: string } }): void => {
    setSelStart(e.target.selectionStart)
    setSelEnd(e.target.selectionEnd)
  }

  /** CodeMirror 编辑器选区变更回调（受控，供 AI 选区工具栏与分屏定位使用）。 */
  const setEditorSelection = useCallback((start: number, end: number): void => {
    setSelStart(start)
    setSelEnd(end)
  }, [])

  /** 阅读画布上鼠标抬起时记录选区文本（供后续操作）。 */
  const setSelectionTextExternal = useCallback((text: string): void => {
    setSelectionText(text)
  }, [])

  const askSelection = useCallback((): void => {
    const text = selectedText().trim()
    if (!text || !raw) {
      showToast('未选中文本：先选中一段文字。')
      return
    }
    setSelectionText(text)
    queueAskWithContext(buildAskSelectionCommand(raw, text, selectionLine()))
    showToast('已准备“询问选中文本”：选中文本已加入上下文，请在输入框补充问题后发送。')
  }, [raw, showToast, selStart, selEnd, draft])

  const runAiOperation = useCallback((operation: string): void => {
    if (!raw) return
    const text = selectedText()
    if (!text.trim()) {
      showToast('未选中文本：先选中一段文字。')
      return
    }
    if (getSnapshot().docMode !== 'view' && dirty) {
      showToast('有未保存修改：请先保存或取消修改，再执行 AI 操作。')
      return
    }
    setSelectionText(text)
    setPendingAiAction(createAiRequestEnvelope({
      operation,
      vaultId: raw.vaultId,
      path: raw.relPath,
      selection: text,
      line: selectionLine(),
      selectionStart: selStart,
      selectionEnd: selEnd,
      expectedHash: raw.contentHash,
    }))
    showToast('已准备「' + operation + '」：输入框只显示自然语言意图，发送后模型将提交修改建议，确认后才写入。')
  }, [raw, dirty, showToast, selStart, selEnd, draft])

  const runCustom = useCallback((): void => {
    const instruction = customOp.trim()
    if (!instruction) {
      showToast('请输入自定义指令。')
      return
    }
    if (!raw) return
    const text = selectedText()
    if (!text.trim()) {
      showToast('未选中文本：先选中一段文字。')
      return
    }
    if (dirty) {
      showToast('有未保存修改：请先保存或取消修改，再执行 AI 操作。')
      return
    }
    setSelectionText(text)
    setPendingAiAction(createAiRequestEnvelope({
      operation: '自定义',
      vaultId: raw.vaultId,
      path: raw.relPath,
      selection: text,
      line: selectionLine(),
      selectionStart: selStart,
      selectionEnd: selEnd,
      customInstruction: instruction,
      expectedHash: raw.contentHash,
    }))
    setCustomOp('')
    showToast('已准备自定义指令：输入框只显示自然语言意图，发送后模型将提交修改建议。')
  }, [raw, customOp, dirty, showToast, selStart, selEnd, draft])

  /** 浮动工具栏统一入口：以显式 text/line 发起 AI 操作（阅读/编辑共用）。 */
  const runAiOnSelection = useCallback((
    operation: string,
    text: string,
    line: number,
    customInstruction?: string,
  ): void => {
    if (!raw) return
    const trim = text?.trim() ?? ''
    if (!trim) {
      showToast('未选中文本：先选中一段文字。')
      return
    }
    if (operation === '询问') {
      setSelectionText(trim)
      queueAskWithContext(buildAskSelectionCommand(raw, trim, line))
      showToast('已准备“询问选中文本”：选中文本已加入上下文，请在输入框补充问题后发送。')
      return
    }
    if (dirty) {
      showToast('有未保存修改：请先保存或取消修改，再执行 AI 操作。')
      return
    }
    setSelectionText(trim)
    const opLabel = customInstruction ? '自定义' : operation
    const displayLabel = customInstruction ? '自定义指令' : operation
    setPendingAiAction(createAiRequestEnvelope({
      operation: opLabel,
      vaultId: raw.vaultId,
      path: raw.relPath,
      selection: trim,
      line,
      customInstruction,
      expectedHash: raw.contentHash,
    }))
    showToast('已准备「' + displayLabel + '」：输入框只显示自然语言意图，发送后模型将提交修改建议。')
  }, [raw, dirty, showToast])

  const doAccept = useCallback((p: ProposalView): void => {
    if (dirty) {
      showToast('有未保存修改：请先保存或取消修改，再接受 AI 建议。')
      return
    }
    setAcceptingId(p.proposalId)
    void acceptProposal(p.proposalId, getSnapshot().activeSessionId).then((res) => {
      setAcceptingId('')
      if (res && res.ok) {
        showToast('已应用 AI 修改' + (res.backupPath ? '（已生成备份）' : ''))
        setProposals((prev) => prev.filter((x) => x.proposalId !== p.proposalId))
        reloadFromDisk(false)
      } else if (res && res.code === 'conflict') {
        setExternal(true)
        showToast('应用冲突：文件在建议生成期间被外部修改，已拒绝应用，未覆盖任何内容。')
      } else {
        showToast('应用失败：' + ((res && (res.message || res.code)) || '未知错误'))
      }
    }).catch((e) => {
      setAcceptingId('')
      showToast(String((e as Error)?.message ?? e))
    })
  }, [dirty, reloadFromDisk, showToast])

  const doReject = useCallback((p: ProposalView): void => {
    void rejectProposal(p.proposalId, getSnapshot().activeSessionId).then((res) => {
      if (res && res.ok) {
        setProposals((prev) => prev.filter((x) => x.proposalId !== p.proposalId))
        showToast('已拒绝 AI 建议，磁盘内容未变。')
      } else {
        showToast('拒绝失败：' + ((res && res.message) || '未知错误'))
      }
    }).catch((e) => showToast(String((e as Error)?.message ?? e)))
  }, [showToast])

  const doRegenerate = useCallback((p: ProposalView): void => {
    if (dirty) {
      showToast('有未保存修改：请先保存或取消修改，再重新生成。')
      return
    }
    void rejectProposal(p.proposalId, getSnapshot().activeSessionId).then(() => {
      setProposals((prev) => prev.filter((x) => x.proposalId !== p.proposalId))
      let line = 1
      if (raw) {
        const idx = raw.content.indexOf(p.oldText)
        if (idx >= 0) line = raw.content.slice(0, idx).split('\n').length
      }
      setSelectionText(p.oldText)
      setPendingAiAction(createAiRequestEnvelope({
        operation: p.reason || '改写',
        vaultId: p.vaultId,
        path: p.path,
        selection: p.oldText,
        line,
        expectedHash: p.expectedHash,
      }))
      showToast('已重新准备「' + (p.reason || '改写') + '」：发送自然语言意图即可继续。')
    }).catch((e) => showToast(String((e as Error)?.message ?? e)))
  }, [dirty, raw, showToast])

  const doUndoAi = useCallback((): void => {
    if (dirty) {
      showToast('有未保存修改：请先保存或取消修改，再撤销 AI 修改。')
      return
    }
    void undoLastAiEdit(getSnapshot().activeSessionId).then((res) => {
      if (res && res.ok) {
        showToast('已撤销 AI 修改，恢复修改前内容。')
        reloadFromDisk(false)
      } else {
        showToast('撤销失败：' + ((res && (res.message || res.code)) || '未知错误'))
      }
    }).catch((e) => showToast(String((e as Error)?.message ?? e)))
  }, [dirty, reloadFromDisk, showToast])

  const probeNotePath = useCallback((target: string): Promise<string | null> => {
    if (!raw) return Promise.resolve(null)
    const candidates = buildTargetCandidates(raw.relPath, target)
    const attempt = (paths: string[]): Promise<string | null> => {
      if (!paths.length) return Promise.resolve(null)
      const path = paths[0]
      return apiGet(noteRawUrl(raw.vaultId, path)).then((d) => {
        return d && d.ok ? (d as NoteRawData).relPath : attempt(paths.slice(1))
      }).catch(() => attempt(paths.slice(1)))
    }
    return attempt(candidates)
  }, [raw])

  const onWikilink = useCallback((target: string, subpath?: string): void => {
    if (!raw) return
    const head = target || raw.relPath
    void probeNotePath(head).then((resolved) => {
      if (!resolved) {
        showToast('未找到内部链接目标：' + (target || '当前笔记'))
        return
      }
      openNoteInReader({ vaultId: raw.vaultId, vaultName: raw.vaultName, relPath: resolved, heading: subpath || undefined })
    })
  }, [probeNotePath, raw, showToast])

  const resolveImage = useCallback((target: string): Promise<string | null> => {
    if (!raw) return Promise.resolve(null)
    return fetchAttachment(raw.vaultId, target)
  }, [raw])

  const resolveEmbed = useCallback((target: string, subpath?: string): Promise<string | '__cycle__' | null> => {
    if (!raw) return Promise.resolve(null)
    const key = raw.relPath
    return probeNotePath(target || '').then((resolved) => {
      if (!resolved) return null
      if (resolved === key) return '__cycle__'
      return apiGet(noteRawUrl(raw.vaultId, resolved)).then((d) => {
        if (d && d.ok) return (d as NoteRawData).content
        return null
      })
    })
  }, [probeNotePath, raw])

  const renderHandlers = useMemo<RenderHandlers>(() => ({
    onWikilink,
    resolveImage,
    resolveEmbed,
  }), [onWikilink, resolveEmbed, resolveImage])

  return {
    snap, openNote, raw, draft, dirty, saving, conflict, external, err, loading, backlinks, toast,
    selStart, selEnd, customOp, proposals, undoState, acceptingId, canEdit, hasSelection,
    scrollRef, editorRef, renderHandlers, showToast, setSelectionTextExternal,
    setDraft: (v) => { setDraft(v); setDirty(true) },
    setDirty, setExternal, setConflict, setCustomOp,
    setEditorSelection, onEditorSelect,
    selectedText, selectionLine,
    doSave, forceOverwrite, reloadFromDisk, doUndo, doRedo,
    currentHeadingRange, onSelectText, addFullNote, askNote, askHeading, copyLocator,
    askSelection, runAiOperation, runCustom, runAiOnSelection, doAccept, doReject, doRegenerate, doUndoAi,
  }
}
