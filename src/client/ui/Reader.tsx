/**
 * Reader/Editor 双模式（Phase 2 + Phase 3）。
 * 阅读模式：安全 mdrender 元素树 + TOC + 反链 + wikilink 跳转 + 在 Obsidian 打开。
 * 编辑模式：受控 textarea（原生撤销/重做）、未保存状态、EOL 保留、
 * 外部修改检测（file-state 轮询 4s）、hash 冲突保存保护（拒绝覆盖 + 明示覆盖）。
 * Phase 3：编辑模式选区追踪 → AI 操作菜单（询问/改写/精简/扩写/学术化/解释/
 * 提取要点/补充论证/检查逻辑/自定义指令，只填指令绝不直接写文件）；
 * 按 session+vaultId+path 轮询待处理 Proposal，渲染原文/建议文本/Diff，
 * 接受（Host 再次 expectedHash 校验）/拒绝/重新生成/一次撤销。
 * 手动保存 = 显式用户行为（Host 侧免审批，但仍受 writeMode/allowWrite 门）。
 */
import React, { useEffect, useRef, useState } from 'react'
import { useSyncExternalStore } from 'react'
import { apiGet, noteRawUrl, fileStateUrl, saveNote, fetchAttachment, enc, proposalsUrl, acceptProposal, rejectProposal, undoLastAiEdit, undoAiUrl } from '../api.js'
import type { NoteRawData, ProposalView, UndoState } from '../api.js'
import { getSnapshot, subscribe, toggleRight, readerBack, readerForward, setSelectionText, queueAskWithContext, setPendingAiAction, openNoteInReader, compareWithPrevious } from '../store.js'
import { buildAskNoteCommand, buildAskHeadingCommand, buildAskSelectionCommand, headingRanges, headingRangeForLine } from '../ask-command.js'
import type { HeadingRange } from '../ask-command.js'
import { renderMarkdownLines } from '../../shared/mdrender.js'
import type { MdNode } from '../../shared/mdrender.js'

interface BacklinkView {
  path: string
  display: string
  heading?: string
  line: number
  kind: string
  citation: string
}

interface DiffLine {
  kind: 'same' | 'del' | 'add'
  text: string
}

/** AI 操作菜单（编辑模式选区）。 */
const AI_OPERATIONS = ['询问', '改写', '精简', '扩写', '学术化', '解释', '提取要点', '补充论证', '检查逻辑', '自定义指令']

function normalizeDraft(content: string): string {
  return content.replace(/\r\n/g, '\n')
}

function restoreEol(normalized: string, eol: 'crlf' | 'lf'): string {
  return eol === 'crlf' ? normalized.split('\n').join('\r\n') : normalized
}

/** 轻量三段式行 Diff：公共前缀 + 删除行 + 新增行 + 公共后缀。 */
function computeDiff(oldText: string, newText: string): DiffLine[] {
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

function treeToReact(nodes: MdNode[], opts: { onWikilink(target: string): void; onImage(src: string): void; headingRefs: Map<number, HTMLElement> }): React.ReactNode[] {
  let headingIndex = 0
  const map = (list: MdNode[]): React.ReactNode[] => list.map((node, i) => {
    if (node.t === 'text') return node.v
    const attrs: Record<string, unknown> = { ...node.attrs }
    if (node.tag === 'hr') {
      return React.createElement('div', { key: i, className: 'obw-hr' })
    }
    if (node.tag === 'a' && attrs['data-wikilink']) {
      const target = String(attrs['data-wikilink'])
      attrs.onClick = (e: { preventDefault(): void }) => {
        e.preventDefault()
        opts.onWikilink(target)
      }
      delete attrs['data-wikilink']
    } else if (node.tag === 'a' && attrs['data-href']) {
      const href = String(attrs['data-href'])
      attrs.onClick = (e: { preventDefault(): void }) => {
        e.preventDefault()
        if (/^https?:\/\//i.test(href)) window.open(href, '_blank', 'noopener')
        else opts.onWikilink(href)
      }
      delete attrs['data-href']
    } else if (node.tag === 'img' && attrs['data-src']) {
      const src = String(attrs['data-src'])
      delete attrs['data-src']
      attrs.onClick = () => opts.onImage(src)
      attrs.title = '点击加载图片：' + src
      attrs.style = { cursor: 'pointer', color: 'var(--dsw-alias-brand-primary, #79a9ff)', fontSize: 12 }
      return React.createElement('span', { key: i, ...attrs }, '🖼 ' + (String(node.attrs.alt || '图片') || '附件'))
    }
    if (/^h[1-6]$/.test(node.tag)) {
      const idx = headingIndex++
      attrs.id = 'obw-h-' + idx
      attrs.ref = (dom: HTMLElement | null) => {
        if (dom) opts.headingRefs.set(idx, dom)
      }
    }
    return React.createElement(node.tag, { key: i, ...attrs }, map(node.children))
  })
  return map(nodes)
}

function openInObsidian(vaultName: string, relPath: string): void {
  const uri = 'obsidian://open?vault=' + encodeURIComponent(vaultName) + '&file=' + encodeURIComponent(relPath)
  window.location.href = uri
}

export function Reader(): React.ReactElement {
  const snap = useSyncExternalStore(subscribe, getSnapshot)
  const openNote = snap.openNote
  const [mode, setMode] = useState<'view' | 'edit'>('view')
  const [raw, setRaw] = useState<NoteRawData | null>(null)
  const [draft, setDraft] = useState('')
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [conflict, setConflict] = useState<{ currentHash: string; currentContent: string } | null>(null)
  const [external, setExternal] = useState(false)
  const [err, setErr] = useState('')
  const [loading, setLoading] = useState(false)
  const [images, setImages] = useState<Record<string, string>>({})
  const [backlinks, setBacklinks] = useState<BacklinkView[]>([])
  const [toast, setToast] = useState('')
  // Phase 3：编辑模式选区与 AI 建议
  const [selStart, setSelStart] = useState(0)
  const [selEnd, setSelEnd] = useState(0)
  const [customOp, setCustomOp] = useState('')
  const [proposals, setProposals] = useState<ProposalView[]>([])
  const [undoState, setUndoState] = useState<UndoState>({ available: false })
  const [acceptingId, setAcceptingId] = useState('')
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const headingRefs = useRef(new Map<number, HTMLElement>())
  const editorRef = useRef<HTMLTextAreaElement | null>(null)
  const toastTimer = useRef<number | null>(null)

  /** 新 toast 替换旧 toast 时取消旧清空定时器，避免旧定时器提前吞掉新提示（浏览器验收发现）。 */
  const showToast = (text: string): void => {
    setToast(text)
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => {
      toastTimer.current = null
      setToast('')
    }, 3000)
  }

  const vault = (snap.state?.vaults ?? []).find((v) => v.id === openNote?.vaultId)
  const canEdit = !!openNote && !!raw && (snap.state?.writeMode ?? 'off') === 'ask' && vault?.allowWrite === true && /\.md$/i.test(openNote.relPath)
  const hasSelection = selEnd > selStart && selEnd <= draft.length

  useEffect(() => {
    if (!openNote) return
    setLoading(true)
    setErr('')
    setMode('view')
    setDirty(false)
    setConflict(null)
    setExternal(false)
    setDraft('')
    setRaw(null)
    setBacklinks([])
    setProposals([])
    setSelStart(0)
    setSelEnd(0)
    headingRefs.current = new Map()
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
  }, [openNote?.vaultId, openNote?.relPath])

  useEffect(() => {
    if (!openNote?.heading || !raw) return
    const idx = raw.outline.findIndex((h) => h.anchor === openNote.heading || h.text === openNote.heading)
    if (idx < 0) return
    const timer = window.setTimeout(() => {
      headingRefs.current.get(idx)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }, 200)
    return () => window.clearTimeout(timer)
  }, [raw, openNote?.heading])

  useEffect(() => {
    if (!raw) return
    const timer = window.setInterval(() => {
      void apiGet(fileStateUrl(raw.vaultId, raw.relPath)).then((d) => {
        if (!d || !d.ok) return
        if (d.contentHash === raw.contentHash) return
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
  }, [raw?.vaultId, raw?.relPath, raw?.contentHash, mode])

  // Phase 3：按 session + vaultId + path 轮询待处理 Proposal（2s）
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
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [snap.activeSessionId, openNote?.vaultId, openNote?.relPath, raw?.contentHash])

  // Phase 3：撤销可用状态轮询（3s）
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
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [snap.activeSessionId, raw?.contentHash])

  const reloadFromDisk = (acceptExternal: boolean): void => {
    if (!raw) return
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
  }

  const doSave = (): void => {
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
  }

  const forceOverwrite = (): void => {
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
  }

  /** 定位“当前标题”：优先按滚动位置估算视口中心行，其次按视图选区，最后回退第一个标题。 */
  const currentHeadingRange = (): HeadingRange | undefined => {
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
  }

  const onSelectText = (): void => {
    const selection = window.getSelection()
    const selected = selection ? selection.toString().trim() : ''
    if (!selected || !raw) {
      if (!selected) showToast('未选中文本：先选中一段文字。')
      return
    }
    const lines = raw.content.split('\n')
    const idx = raw.content.indexOf(selected.slice(0, 40))
    let line = 1
    if (idx >= 0) {
      const before = raw.content.slice(0, idx)
      line = before.split('\n').length
    }
    setSelectionText(selected)
    queueAskWithContext(buildAskSelectionCommand(raw, selected, line))
    showToast('已准备“询问选中文本”：选中文本已加入上下文，请在输入框补充问题后发送。')
  }

  const addFullNote = (): void => {
    if (!raw) return
    queueAskWithContext({
      question: '',
      withSelection: false,
      contextItems: [{ path: raw.relPath }],
      contextLabel: raw.relPath,
    })
    showToast('已把整篇笔记加入上下文。')
  }

  /** 询问当前笔记：整篇笔记上下文与提问作为同一条命令入队，无需先手动“加入上下文”。 */
  const askNote = (): void => {
    if (!raw) return
    queueAskWithContext(buildAskNoteCommand(raw))
    showToast('已准备“询问当前笔记”：整篇笔记已加入上下文，请在输入框补充问题后发送。')
  }

  /** 询问当前标题：对应标题范围的上下文与提问作为同一条命令入队。 */
  const askHeading = (range?: HeadingRange): void => {
    if (!raw) return
    const r = range ?? currentHeadingRange()
    if (!r) {
      showToast('本笔记没有标题，无法执行“询问当前标题”。')
      return
    }
    queueAskWithContext(buildAskHeadingCommand(raw, r))
    showToast('已准备“询问当前标题”：标题「' + r.heading.text + '」范围已加入上下文，请在输入框补充问题后发送。')
  }

  const copyLocator = (): void => {
    if (!raw) return
    void navigator.clipboard.writeText(raw.citation).then(() => showToast('已复制来源定位：' + raw.citation)).catch(() => showToast('复制失败：' + raw.citation))
  }

  const wikilinkClick = (target: string): void => {
    if (!raw) return
    const clean = target.split('#')[0].trim()
    let candidate = clean
    if (!/\.md$/i.test(candidate)) candidate = candidate + '.md'
    const base = raw.relPath.includes('/') ? raw.relPath.slice(0, raw.relPath.lastIndexOf('/') + 1) : ''
    const tryPaths = [base + candidate, candidate]
    const attempt = (paths: string[]): void => {
      if (!paths.length) {
        showToast('未找到内部链接目标：' + target)
        return
      }
      const path = paths[0]
      apiGet(noteRawUrl(raw.vaultId, path)).then((d) => {
        if (d && d.ok) {
          const heading = target.includes('#') ? target.split('#')[1] : undefined
          openNoteInReader({ vaultId: raw.vaultId, vaultName: raw.vaultName, relPath: (d as NoteRawData).relPath, heading })
        } else {
          attempt(paths.slice(1))
        }
      }).catch(() => attempt(paths.slice(1)))
    }
    attempt(tryPaths)
  }

  const imageClick = (src: string): void => {
    if (!raw) return
    if (images[src]) {
      showToast('图片已加载')
      return
    }
    const base = raw.relPath.includes('/') ? raw.relPath.slice(0, raw.relPath.lastIndexOf('/') + 1) : ''
    void fetchAttachment(raw.vaultId, base + src).then((url) => {
      if (url) {
        setImages((prev) => ({ ...prev, [src]: url }))
      } else {
        showToast('图片加载失败或不受支持：' + src)
      }
    })
  }

  const doUndo = (): void => {
    editorRef.current?.focus()
    try { document.execCommand('undo') } catch { /* 浏览器不支持时静默 */ }
  }

  const doRedo = (): void => {
    editorRef.current?.focus()
    try { document.execCommand('redo') } catch { /* 浏览器不支持时静默 */ }
  }

  // ── Phase 3：编辑模式选区与 AI 操作 ──

  const selectionLine = (): number => draft.slice(0, selStart).split('\n').length
  const selectedText = (): string => draft.slice(selStart, selEnd)

  const onEditorSelect = (e: { target: { selectionStart: number; selectionEnd: number; value?: string } }): void => {
    setSelStart(e.target.selectionStart)
    setSelEnd(e.target.selectionEnd)
  }

  /** 询问选中文本（编辑模式，用 textarea 选区）：统一命令，上下文与提问原子入队。 */
  const askSelection = (): void => {
    const text = selectedText().trim()
    if (!text || !raw) {
      showToast('未选中文本：先选中一段文字。')
      return
    }
    const line = selectionLine()
    setSelectionText(text)
    queueAskWithContext(buildAskSelectionCommand(raw, text, line))
    showToast('已准备“询问选中文本”：选中文本已加入上下文，请在输入框补充问题后发送。')
  }

  /** AI 操作：只填明确指令（InputButton 写入输入框），绝不直接写文件。 */
  const runAiOperation = (operation: string): void => {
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
    const line = selectionLine()
    setSelectionText(text)
    setPendingAiAction({
      operation,
      selectionText: text,
      path: raw.relPath,
      startLine: line,
      expectedHash: raw.contentHash,
      label: raw.relPath + '（' + operation + '）',
    })
    showToast('已生成「' + operation + '」指令：发送消息后模型将提交修改建议，确认后才写入。')
  }

  /** 自定义指令：菜单内输入框确认后走同一通道。 */
  const runCustom = (): void => {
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
    const line = selectionLine()
    setSelectionText(text)
    setPendingAiAction({
      operation: '自定义',
      selectionText: text,
      path: raw.relPath,
      startLine: line,
      customInstruction: instruction,
      expectedHash: raw.contentHash,
      label: raw.relPath + '（自定义指令）',
    })
    setCustomOp('')
    showToast('已生成自定义指令：发送消息后模型将提交修改建议，确认后才写入。')
  }

  /** 接受建议（Host 再次校验 expectedHash；冲突/不唯一/未找到一律拒绝，绝不覆盖）。 */
  const doAccept = (p: ProposalView): void => {
    if (dirty) {
      showToast('有未保存修改：请先保存或取消修改，再接受 AI 建议。')
      return
    }
    setAcceptingId(p.proposalId)
    void acceptProposal(p.proposalId, snap.activeSessionId).then((res) => {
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
  }

  const doReject = (p: ProposalView): void => {
    void rejectProposal(p.proposalId, snap.activeSessionId).then((res) => {
      if (res && res.ok) {
        setProposals((prev) => prev.filter((x) => x.proposalId !== p.proposalId))
        showToast('已拒绝 AI 建议，磁盘内容未变。')
      } else {
        showToast('拒绝失败：' + ((res && res.message) || '未知错误'))
      }
    }).catch((e) => showToast(String((e as Error)?.message ?? e)))
  }

  /** 重新生成：拒绝当前建议并重新发起同一操作的指令。 */
  const doRegenerate = (p: ProposalView): void => {
    if (dirty) {
      showToast('有未保存修改：请先保存或取消修改，再重新生成。')
      return
    }
    void rejectProposal(p.proposalId, snap.activeSessionId).then(() => {
      setProposals((prev) => prev.filter((x) => x.proposalId !== p.proposalId))
      let line = 1
      if (raw) {
        const idx = raw.content.indexOf(p.oldText)
        if (idx >= 0) line = raw.content.slice(0, idx).split('\n').length
      }
      setSelectionText(p.oldText)
      setPendingAiAction({
        operation: p.reason || '改写',
        selectionText: p.oldText,
        path: p.path,
        startLine: line,
        expectedHash: p.expectedHash,
        label: p.path + '（重新生成：' + (p.reason || '改写') + '）',
      })
      showToast('已重新生成「' + (p.reason || '改写') + '」指令，请发送消息。')
    }).catch((e) => showToast(String((e as Error)?.message ?? e)))
  }

  /** 一次撤销（Host 校验文件未被再次改动，否则拒绝）。 */
  const doUndoAi = (): void => {
    if (dirty) {
      showToast('有未保存修改：请先保存或取消修改，再撤销 AI 修改。')
      return
    }
    void undoLastAiEdit(snap.activeSessionId).then((res) => {
      if (res && res.ok) {
        showToast('已撤销 AI 修改，恢复修改前内容。')
        reloadFromDisk(false)
      } else {
        showToast('撤销失败：' + ((res && (res.message || res.code)) || '未知错误'))
      }
    }).catch((e) => showToast(String((e as Error)?.message ?? e)))
  }

  if (!snap.rightOpen) return React.createElement('div')
  if (!openNote) {
    return React.createElement('div', { className: 'obw-reader' },
      React.createElement('div', { className: 'obw-head' },
        React.createElement('span', { className: 'obw-title' }, '笔记阅读器'),
        React.createElement('button', { className: 'obw-btn', onClick: () => toggleRight(false) }, '×'),
      ),
      React.createElement('div', { className: 'obw-scroll obw-muted' }, '在左侧导航中点击一篇笔记即可在此阅读或编辑。对话区不受影响。'),
    )
  }

  const title = raw ? raw.title : openNote.relPath
  const pathLabel = (raw ? raw.vaultName + '/' + raw.relPath : openNote.vaultName + '/' + openNote.relPath) +
    (raw ? ' · ' + raw.totalLines + ' 行 · ' + raw.size + ' 字符' : '')

  return React.createElement('div', { className: 'obw-reader' },
    React.createElement('div', { className: 'obw-head' },
      React.createElement('button', { className: 'obw-btn', title: '上一个笔记', disabled: snap.readerIndex <= 0, onClick: readerBack }, '←'),
      React.createElement('button', { className: 'obw-btn', title: '下一个笔记', disabled: snap.readerIndex >= snap.readerStack.length - 1, onClick: readerForward }, '→'),
      React.createElement('span', { className: 'obw-title' }, (dirty ? '● ' : '') + title),
      React.createElement('span', { className: 'obw-tab' + (mode === 'view' ? ' obw-tab-active' : ''), style: { cursor: 'pointer' }, onClick: () => setMode('view') }, '阅读'),
      React.createElement('button', {
        className: 'obw-tab',
        disabled: !canEdit,
        title: canEdit ? '编辑 Markdown 源码' : '只读模式：需在设置中开启写入并授权该 Vault（AI 辅助编辑模式）',
        onClick: () => setMode('edit'),
      }, '编辑'),
      React.createElement('button', { className: 'obw-btn', onClick: () => toggleRight(false) }, '×'),
    ),
    React.createElement('div', { className: 'obw-pathbar' }, pathLabel),
    mode === 'edit' && React.createElement('div', { className: 'obw-editor-toolbar' },
      React.createElement('button', { className: 'obw-btn', disabled: saving || !dirty, onClick: doSave }, saving ? '保存中…' : '保存'),
      React.createElement('button', { className: 'obw-btn', disabled: !dirty, title: '放弃未保存修改，恢复磁盘内容', onClick: () => reloadFromDisk(true) }, '取消修改'),
      React.createElement('button', { className: 'obw-btn', title: '撤销（原生编辑历史）', onClick: doUndo }, '撤销'),
      React.createElement('button', { className: 'obw-btn', title: '重做（原生编辑历史）', onClick: doRedo }, '重做'),
      React.createElement('button', {
        className: 'obw-btn',
        disabled: !undoState.available,
        title: undoState.available ? '撤销最近一次 AI 修改（仅一次）：' + (undoState.path || '') : '没有可撤销的 AI 修改',
        onClick: doUndoAi,
      }, '撤销 AI'),
      dirty && React.createElement('span', { className: 'obw-dirty-tag' }, '未保存'),
    ),
    mode === 'edit' && external && React.createElement('div', { className: 'obw-banner-warn' },
      React.createElement('span', {}, '⚠ 文件已在外部（如 Obsidian）被修改。'),
      React.createElement('button', { className: 'obw-btn', onClick: () => reloadFromDisk(true) }, '放弃我的修改并重载'),
      React.createElement('button', { className: 'obw-btn', onClick: () => setExternal(false) }, '忽略'),
    ),
    mode === 'edit' && conflict && React.createElement('div', { className: 'obw-conflict' },
      React.createElement('div', {}, '保存冲突：文件在打开后被外部修改。你可以重载外部版本，或明确覆盖。'),
      React.createElement('div', { className: 'obw-conflict-actions' },
        React.createElement('button', { className: 'obw-btn', onClick: () => reloadFromDisk(true) }, '用外部版本重载'),
        React.createElement('button', { className: 'obw-btn obw-btn-danger', disabled: saving, title: '以编辑器当前内容覆盖外部版本（显式确认）', onClick: forceOverwrite }, '仍以我的内容覆盖'),
        React.createElement('button', { className: 'obw-btn', onClick: () => setConflict(null) }, '取消'),
      ),
      React.createElement('pre', { className: 'obw-conflict-pre' }, conflict.currentContent.slice(0, 4000)),
    ),
    // Phase 3：AI 操作菜单（编辑模式 + 选区非空）
    mode === 'edit' && hasSelection && React.createElement('div', { className: 'obw-ai-menu' },
      React.createElement('div', { className: 'obw-ai-menu-title' }, 'AI 操作（' + selectedText().length + ' 字符）'),
      React.createElement('div', { className: 'obw-ai-menu-actions' },
        AI_OPERATIONS.map((op) => op === '自定义指令'
          ? React.createElement('span', { key: op, className: 'obw-ai-custom' },
            React.createElement('input', {
              className: 'obw-input obw-ai-custom-input',
              value: customOp,
              placeholder: '自定义指令…',
              onChange: (e: { target: { value: string } }) => setCustomOp(e.target.value),
            }),
            React.createElement('button', { className: 'obw-btn', onClick: runCustom }, '执行'))
          : React.createElement('button', {
            key: op,
            className: 'obw-btn obw-ai-btn',
            onClick: () => op === '询问' ? askSelection() : runAiOperation(op),
          }, op)),
      ),
      dirty && React.createElement('div', { className: 'obw-ai-warn' }, '⚠ 有未保存修改：AI 操作将拒绝执行，请先保存或取消修改。'),
    ),
    // Phase 3：待处理 AI 建议（原文 + 建议文本 + Diff + 接受/拒绝/重新生成）
    mode === 'edit' && proposals.length > 0 && React.createElement('div', { className: 'obw-proposals' },
      proposals.map((p) => React.createElement('div', { key: p.proposalId, className: 'obw-proposal' },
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
            computeDiff(p.oldText, p.newText).slice(0, 200).map((line, i) => React.createElement('div', {
              key: i,
              className: 'obw-diff-line obw-diff-' + line.kind,
            }, (line.kind === 'del' ? '− ' : line.kind === 'add' ? '+ ' : '  ') + (line.text || ' '))),
          ),
        ),
        React.createElement('div', { className: 'obw-proposal-actions' },
          React.createElement('button', {
            className: 'obw-btn',
            disabled: acceptingId === p.proposalId,
            title: '接受：Host 将再次校验 expectedHash 后原子写盘',
            onClick: () => doAccept(p),
          }, acceptingId === p.proposalId ? '应用中…' : '接受'),
          React.createElement('button', { className: 'obw-btn', title: '拒绝：磁盘不变', onClick: () => doReject(p) }, '拒绝'),
          React.createElement('button', { className: 'obw-btn', title: '拒绝并重新生成同一操作指令', onClick: () => doRegenerate(p) }, '重新生成'),
        ),
      )),
    ),
    mode === 'edit' && React.createElement('textarea', {
      className: 'obw-editor',
      ref: editorRef,
      value: draft,
      spellCheck: false,
      autoCapitalize: 'off',
      autoCorrect: 'off',
      onChange: (e: { target: { value: string } }) => {
        setDraft(e.target.value)
        setDirty(true)
      },
      onSelect: onEditorSelect,
      onKeyUp: (e: { target: { selectionStart: number; selectionEnd: number } }) => onEditorSelect(e),
      onMouseUp: (e: { target: { selectionStart: number; selectionEnd: number } }) => onEditorSelect(e),
    }),
    mode === 'view' && raw && raw.outline.length > 0 && React.createElement('div', { className: 'obw-toc' },
      raw.outline.map((h, i) => React.createElement('span', {
        key: i,
        className: 'obw-toc-item',
        style: { marginLeft: (h.level - 1) * 8 },
        onClick: () => {
          headingRefs.current.get(i)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
        },
      }, h.text)),
    ),
    mode === 'view' && React.createElement('div', { className: 'obw-actions' },
      React.createElement('button', { className: 'obw-btn', onClick: addFullNote, disabled: !raw }, '加入上下文'),
      React.createElement('button', { className: 'obw-btn', onClick: askNote, disabled: !raw }, '询问当前笔记'),
      React.createElement('button', { className: 'obw-btn', onClick: () => askHeading(), disabled: !raw }, '询问当前标题'),
      React.createElement('button', { className: 'obw-btn', onClick: onSelectText, disabled: !raw }, '询问选中文本'),
      React.createElement('button', {
        className: 'obw-btn',
        disabled: !raw || snap.readerIndex <= 0,
        title: snap.readerIndex <= 0 ? '先在阅读器中打开至少两篇笔记' : '与上一篇打开的笔记比较（两篇全文加入上下文并生成比较提问）',
        onClick: () => {
          const res = compareWithPrevious()
          if (!res.ok) showToast(res.message ?? '无法比较')
        },
      }, '比较两篇'),
      React.createElement('button', { className: 'obw-btn', onClick: copyLocator, disabled: !raw }, '复制定位'),
      React.createElement('button', {
        className: 'obw-btn',
        disabled: !raw,
        onClick: () => raw && openInObsidian(raw.vaultName, raw.relPath),
      }, '在 Obsidian 打开'),
    ),
    mode === 'view' && React.createElement('div', {
      className: 'obw-scroll',
      ref: scrollRef,
      onMouseUp: () => {
        const selection = window.getSelection()
        const selected = selection ? selection.toString().trim() : ''
        setSelectionText(selected)
      },
    },
      loading && React.createElement('div', { className: 'obw-muted' }, '读取中…'),
      err && React.createElement('div', { className: 'obw-warn' }, err),
      raw && React.createElement('div', { className: 'obw-md' },
        ...treeToReact(renderMarkdownLines(raw.content.split('\n')), {
          onWikilink: wikilinkClick,
          onImage: imageClick,
          headingRefs: headingRefs.current,
        }),
        Object.keys(images).length > 0 && React.createElement('div', { style: { marginTop: 10 } },
          Object.entries(images).map(([src, url]) => React.createElement('img', {
            key: src,
            src: url,
            alt: src,
            style: { maxWidth: '100%', borderRadius: 8, marginBottom: 8, display: 'block' },
          })),
        ),
        backlinks.length > 0 && React.createElement('div', { className: 'obw-backlinks' },
          React.createElement('div', { className: 'obw-backlinks-title' }, '反链（' + backlinks.length + '）'),
          backlinks.map((l, i) => React.createElement('div', {
            key: l.path + ':' + l.line + ':' + i,
            className: 'obw-backlink-row',
            title: l.citation,
            onClick: () => raw && openNoteInReader({
              vaultId: raw.vaultId,
              vaultName: raw.vaultName,
              relPath: l.path,
              startLine: l.line,
            }),
          },
            React.createElement('span', { className: 'obw-backlink-path' }, l.path + (l.heading ? ' # ' + l.heading : '') + ' · L' + l.line),
            React.createElement('span', { className: 'obw-backlink-display' }, l.display || l.kind),
          )),
        ),
      ),
    ),
    toast && React.createElement('div', {
      style: {
        position: 'fixed', bottom: 90, right: 20, zIndex: 1600, maxWidth: 420,
        background: 'rgba(30,34,46,.94)', color: '#f4f4f5', border: '1px solid rgba(255,255,255,.22)',
        borderRadius: 10, padding: '8px 14px', fontSize: 12,
      },
    }, toast),
  )
}
