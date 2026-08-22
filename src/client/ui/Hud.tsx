/** Notion-style floating AI HUD for ask, guarded editing and quick capture. */
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useSyncExternalStore } from 'react'
import {
  applyLocalHudProposal,
  cancelHudRequest,
  createLocalHudRequest,
  hudBridgeStatus,
  localHudResult,
  type HudBridgeContextView,
  type HudBridgeRequestView,
  type HudBridgeStatusView,
  type ProposalView,
} from '../api.js'
import {
  clampHudPoint,
  clampHudSize,
  loadHudUiState,
  matchingSlashCommands,
  saveHudUiState,
  type HudMode,
  type HudOperation,
  type HudUiState,
} from '../hud-model.js'
import { getSnapshot, openNoteAt, readerBack, setHudMinimized, subscribe, toggleHud } from '../store.js'
import { MarkdownReader } from '../markdown/renderer.js'
import { extractCitations } from '../../shared/citations.js'
import { DeepSeekWhale } from '../brand/DeepSeekWhale.js'

const HISTORY_KEY = 'obw.hudPromptHistory'
const EMPTY_HANDLERS = Object.freeze({})

const QUICK_PROMPTS = [
  ['总结', '请用简洁的层级要点总结当前内容，并标出仍需核对的事实。'],
  ['解释', '请用清晰、准确的语言解释当前内容，保留关键概念和限定条件。'],
  ['找矛盾', '请检查当前内容中的矛盾、论证跳跃、证据不足与可能的反例。'],
  ['提取待办', '请从当前内容中提取可以立即执行的待办事项，并按优先级排序。'],
] as const

const OPERATIONS: readonly HudOperation[] = ['改写', '精简', '扩写', '学术化', '解释', '提取要点', '补充论证', '检查逻辑', '自定义']

function loadHistory(): string[] {
  try {
    const value = JSON.parse(localStorage.getItem(HISTORY_KEY) ?? '[]')
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string').slice(0, 8) : []
  } catch {
    return []
  }
}

function saveHistory(question: string, previous: string[]): string[] {
  const next = [question, ...previous.filter((item) => item !== question)].slice(0, 8)
  try { localStorage.setItem(HISTORY_KEY, JSON.stringify(next)) } catch { /* ignore private-mode failures */ }
  return next
}

function statusLabel(request: HudBridgeRequestView | null, clientReady: boolean, proposal: ProposalView | null, mode: HudMode): string {
  if (proposal) return 'Diff 已生成，等待确认'
  if (!request) return mode === 'capture' ? '本地预览，确认后写入' : clientReady ? '就绪' : '等待 Harness 会话在线'
  if (request.status === 'queued') return clientReady ? '等待发送…' : '等待 Harness 当前会话…'
  if (request.status === 'preparing') return '正在附加上下文…'
  if (request.status === 'submitted') return '已发送，等待模型…'
  if (request.status === 'streaming') return request.intent === 'edit' ? 'AI 正在生成 Diff…' : 'AI 正在回答…'
  if (request.status === 'complete') return request.intent === 'capture' ? '捕获预览完成' : '回答完成'
  if (request.status === 'cancelled') return '已取消'
  return request.error || '请求失败'
}

function contextLabel(context: HudBridgeContextView | null): string {
  if (!context) return '不附带笔记'
  const scope = context.selectionText.trim() ? '选区' : '当前笔记'
  return (context.source === 'obsidian' ? 'Obsidian' : '工作台') + ' · ' + scope + ' · ' + context.title
}

function proposalModeLabel(proposal: ProposalView): string {
  if (proposal.mode === 'create') return '新建笔记'
  if (proposal.mode === 'append') return '追加到笔记'
  return '替换选区'
}

function proposalDiff(proposal: ProposalView): React.ReactElement {
  const oldLines = proposal.mode === 'replace' ? proposal.oldText.split('\n') : []
  const newLines = proposal.newText.split('\n')
  return React.createElement('div', { className: 'obw-hud-diff', 'aria-label': '修改 Diff' },
    oldLines.map((line, index) => React.createElement('div', { key: 'old-' + index, className: 'obw-hud-diff-line obw-hud-diff-del' }, '− ' + line)),
    newLines.map((line, index) => React.createElement('div', { key: 'new-' + index, className: 'obw-hud-diff-line obw-hud-diff-add' }, '+ ' + line)))
}

export function HudSurface(): React.ReactElement {
  const snap = useSyncExternalStore(subscribe, getSnapshot)
  const [bridgeStatus, setBridgeStatus] = useState<HudBridgeStatusView | null>(null)
  const [ui, setUi] = useState<HudUiState>(() => loadHudUiState())
  const [question, setQuestion] = useState('')
  const [request, setRequest] = useState<HudBridgeRequestView | null>(null)
  const [proposal, setProposal] = useState<ProposalView | null>(null)
  const [proposalBusy, setProposalBusy] = useState(false)
  const [proposalDisposition, setProposalDisposition] = useState<'accepted' | 'rejected' | ''>('')
  const [proposalMessage, setProposalMessage] = useState('')
  const [history, setHistory] = useState<string[]>(loadHistory)
  const [copyState, setCopyState] = useState('')
  const [slashIndex, setSlashIndex] = useState(0)
  const [citationOpened, setCitationOpened] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)
  const dragRef = useRef<{ dx: number; dy: number } | null>(null)
  const resizeRef = useRef<{ x: number; y: number; width: number; height: number } | null>(null)
  const sendingRef = useRef(false)

  const patchUi = (patch: Partial<HudUiState> | ((current: HudUiState) => Partial<HudUiState>)): void => {
    setUi((current) => ({ ...current, ...(typeof patch === 'function' ? patch(current) : patch), version: 2 }))
  }

  const workbenchContext = useMemo<HudBridgeContextView | null>(() => {
    const note = snap.openNote
    if (!note) return null
    return {
      deviceId: 'harness-workbench',
      source: 'workbench',
      vaultId: note.vaultId,
      vaultName: note.vaultName,
      path: note.relPath,
      title: note.relPath.split('/').at(-1)?.replace(/\.md$/i, '') || note.relPath,
      selectionText: snap.selectionText,
      startLine: snap.selectionLine,
      endLine: snap.selectionLine + Math.max(0, snap.selectionText.split('\n').length - 1),
    }
  }, [snap.openNote, snap.selectionText, snap.selectionLine])

  const externalContext = bridgeStatus?.contextFresh ? bridgeStatus.context ?? null : null
  const selectedContext = !ui.includeContext || ui.scopeMode === 'none' ? null
    : ui.scopeMode === 'workbench' ? workbenchContext
      : ui.scopeMode === 'obsidian' ? externalContext
        : externalContext ?? workbenchContext
  const answer = request?.responseText || request?.partialText || ''
  const citations = useMemo(() => extractCitations(answer), [answer])
  const clientReady = !!bridgeStatus?.clientFresh
  const busy = !!request && ['queued', 'preparing', 'submitted', 'streaming'].includes(request.status)
  const slashMatches = useMemo(() => matchingSlashCommands(question), [question])
  const hasSelection = !!selectedContext?.selectionText.trim()
  const canSend = !busy && (ui.mode === 'edit' ? hasSelection : !!question.trim())

  useEffect(() => { saveHudUiState(ui) }, [ui])
  useEffect(() => { setSlashIndex(0) }, [question])

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      const hotkey = (event.key || '').toLocaleLowerCase()
      if ((event.metaKey || event.ctrlKey) && event.shiftKey && (hotkey === 'h' || event.code === 'Space')) {
        event.preventDefault()
        if (snap.hudOpen) {
          toggleHud(false)
        } else {
          toggleHud(true)
          setHudMinimized(false)
          window.setTimeout(() => textareaRef.current?.focus(), 0)
        }
        return
      }
      if (event.key === 'Escape' && snap.hudOpen && !snap.hudMinimized) setHudMinimized(true)
    }
    // Capture before the Harness shell consumes global Space shortcuts.
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [snap.hudOpen, snap.hudMinimized])

  useEffect(() => {
    if (!snap.hudOpen) return
    let stopped = false
    const poll = async (): Promise<void> => {
      try {
        const next = await hudBridgeStatus()
        if (!stopped) setBridgeStatus(next)
      } catch {
        if (!stopped) setBridgeStatus({ ok: false })
      }
    }
    void poll()
    const timer = window.setInterval(() => { void poll() }, 1_000)
    return () => { stopped = true; window.clearInterval(timer) }
  }, [snap.hudOpen])

  useEffect(() => {
    if (!request || ['complete', 'error', 'cancelled'].includes(request.status)) return
    let stopped = false
    const poll = async (): Promise<void> => {
      try {
        const result = await localHudResult(request.id)
        if (!stopped && result?.ok && result.request) {
          setRequest(result.request as HudBridgeRequestView)
          if (result.proposal) setProposal(result.proposal as ProposalView)
        }
      } catch {
        /* transient polling failures keep the request visible */
      }
    }
    const timer = window.setInterval(() => { void poll() }, 350)
    void poll()
    return () => { stopped = true; window.clearInterval(timer) }
  }, [request?.id, request?.status])

  useEffect(() => {
    const onMove = (event: PointerEvent): void => {
      if (dragRef.current) {
        setUi((current) => ({ ...current, position: clampHudPoint({ x: event.clientX - dragRef.current!.dx, y: event.clientY - dragRef.current!.dy }, current.size) }))
      }
      if (resizeRef.current) {
        const start = resizeRef.current
        setUi((current) => {
          const size = clampHudSize({ width: start.width + event.clientX - start.x, height: start.height + event.clientY - start.y })
          return { ...current, size, position: current.position ? clampHudPoint(current.position, size) : null }
        })
      }
    }
    const onUp = (): void => { dragRef.current = null; resizeRef.current = null }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    return () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp) }
  }, [])

  useEffect(() => {
    const onResize = (): void => setUi((current) => {
      const size = clampHudSize(current.size)
      return { ...current, size, position: current.position ? clampHudPoint(current.position, size) : null }
    })
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const runSlashCommand = (index: number): void => {
    const command = slashMatches[index]
    if (!command) return
    if (command.mode) patchUi({ mode: command.mode, ...(command.operation ? { operation: command.operation } : {}) })
    if (command.scope) patchUi({ scopeMode: command.scope, includeContext: command.scope !== 'none' })
    setQuestion(command.prompt ?? (command.mode === 'capture' ? selectedContext?.selectionText || '' : ''))
    window.setTimeout(() => textareaRef.current?.focus(), 0)
  }

  const send = async (): Promise<void> => {
    const nextQuestion = ui.mode === 'edit' ? question.trim() || `${ui.operation}当前选区。` : question.trim()
    if (!nextQuestion || sendingRef.current || busy || (ui.mode === 'edit' && !hasSelection)) return
    sendingRef.current = true
    setCopyState('')
    setProposal(null)
    setProposalDisposition('')
    setProposalMessage('')
    try {
      const result = await createLocalHudRequest({
        question: nextQuestion,
        context: selectedContext,
        intent: ui.mode,
        ...(ui.mode === 'edit' ? { operation: ui.operation, ...(question.trim() ? { customInstruction: question.trim() } : {}) } : {}),
        ...(ui.mode === 'capture' ? { capturePath: ui.capturePath } : {}),
      })
      if (!result?.ok || !result.request) throw new Error(result?.message || 'HUD 请求创建失败')
      setRequest(result.request as HudBridgeRequestView)
      if (result.proposal) setProposal(result.proposal as ProposalView)
      setHistory((previous) => saveHistory(nextQuestion, previous))
      setQuestion('')
    } catch (error) {
      setRequest({
        id: 'local-error', origin: 'harness', intent: ui.mode, status: 'error', question: nextQuestion,
        context: selectedContext, createdAt: Date.now(), updatedAt: Date.now(),
        partialText: '', responseText: '', error: String((error as Error)?.message ?? error),
      })
    } finally {
      sendingRef.current = false
    }
  }

  const actOnProposal = async (action: 'accept' | 'reject'): Promise<void> => {
    if (!request || !proposal || proposalBusy) return
    setProposalBusy(true)
    setProposalMessage('')
    try {
      const result = await applyLocalHudProposal(request.id, proposal.proposalId, action)
      if (!result?.ok) throw new Error(result?.message || '处理 Diff 失败')
      setProposalDisposition(action === 'accept' ? 'accepted' : 'rejected')
      setProposalMessage(action === 'accept' ? '已确认并安全写入笔记。' : '已放弃建议，笔记未改动。')
    } catch (error) {
      setProposalMessage(String((error as Error)?.message ?? error))
    } finally {
      setProposalBusy(false)
    }
  }

  const copyAnswer = async (): Promise<void> => {
    if (!answer) return
    try {
      await navigator.clipboard.writeText(answer)
      setCopyState('已复制')
      window.setTimeout(() => setCopyState(''), 1_500)
    } catch {
      setCopyState('复制失败')
    }
  }

  const openCitation = (citation: ReturnType<typeof extractCitations>[number]): void => {
    const vault = snap.state?.vaults.find((candidate) => candidate.name === citation.vaultName)
    if (!vault) {
      setProposalMessage('找不到引用所属 Vault：' + citation.vaultName)
      return
    }
    openNoteAt(vault.id, vault.name, citation.relPath, citation.heading, citation.startLine, citation.endLine)
    setCitationOpened(true)
  }

  const resetConversation = (): void => {
    setRequest(null)
    setProposal(null)
    setProposalDisposition('')
    setProposalMessage('')
    setCitationOpened(false)
    window.setTimeout(() => textareaRef.current?.focus(), 0)
  }

  const togglePin = (): void => {
    const rect = panelRef.current?.getBoundingClientRect()
    patchUi((current) => ({
      pinned: !current.pinned,
      ...(rect ? { position: clampHudPoint({ x: rect.left, y: rect.top }, current.size) } : {}),
    }))
  }

  const panelPosition = ui.position
    ? ui.pinned
      ? { right: 18, top: ui.position.y, left: 'auto', bottom: 'auto' }
      : { left: ui.position.x, top: ui.position.y, right: 'auto', bottom: 'auto' }
    : ui.pinned ? { right: 18, top: 24, left: 'auto', bottom: 'auto' } : {}

  if (!snap.hudOpen) {
    return React.createElement('button', {
      type: 'button', className: 'obw-hud-launcher', title: '打开 AI HUD（⌘⇧H）', 'aria-label': '打开 AI HUD',
      onClick: () => { toggleHud(true); window.setTimeout(() => textareaRef.current?.focus(), 0) },
    }, React.createElement(DeepSeekWhale, { size: 18, thinking: busy }), React.createElement('span', {}, 'AI'))
  }

  if (snap.hudMinimized) {
    const miniStyle = ui.position
      ? ui.pinned ? { right: 18, top: ui.position.y, left: 'auto', bottom: 'auto' } : { left: ui.position.x, top: ui.position.y, right: 'auto', bottom: 'auto' }
      : undefined
    return React.createElement('div', { className: 'obw-hud obw-hud-mini', style: miniStyle, 'data-obw-hud': 'minimized', 'data-pinned': String(ui.pinned) },
      React.createElement('button', { type: 'button', className: 'obw-hud-mini-main', onClick: () => setHudMinimized(false), title: '展开 AI HUD' },
        React.createElement(DeepSeekWhale, { size: 18, thinking: busy }),
        React.createElement('span', { className: 'obw-hud-mini-label' }, statusLabel(request, clientReady, proposal, ui.mode))),
      React.createElement('button', { type: 'button', className: 'obw-hud-icon-btn', onClick: () => toggleHud(false), title: '关闭 AI HUD', 'aria-label': '关闭 AI HUD' }, '×'))
  }

  return React.createElement('section', {
    ref: panelRef,
    className: 'obw-hud' + (ui.pinned ? ' obw-hud-pinned' : ''),
    style: { ...panelPosition, width: ui.size.width, height: ui.size.height },
    role: 'dialog',
    'aria-label': 'AI 悬浮工作台',
    'data-obw-hud': request?.status ?? 'idle',
    'data-mode': ui.mode,
    'data-pinned': String(ui.pinned),
  },
    React.createElement('header', {
      className: 'obw-hud-head' + (ui.pinned ? '' : ' obw-hud-drag'),
      onPointerDown: (event: React.PointerEvent) => {
        if (ui.pinned) return
        const target = event.target as HTMLElement
        if (target.closest('button,select,input,textarea')) return
        const rect = panelRef.current?.getBoundingClientRect()
        if (!rect) return
        dragRef.current = { dx: event.clientX - rect.left, dy: event.clientY - rect.top }
        patchUi({ position: { x: rect.left, y: rect.top } })
        event.currentTarget.setPointerCapture?.(event.pointerId)
      },
    },
      React.createElement('div', { className: 'obw-hud-brand' },
        React.createElement(DeepSeekWhale, { size: 19, thinking: busy }),
        React.createElement('div', {},
          React.createElement('div', { className: 'obw-hud-title' }, 'AI 笔记工作台'),
          React.createElement('div', { className: 'obw-hud-subtitle' }, '输入 / 查看命令 · ⌘⇧H 开关'))),
      React.createElement('div', { className: 'obw-hud-head-actions' },
        React.createElement('button', { type: 'button', className: 'obw-hud-icon-btn' + (ui.pinned ? ' obw-hud-icon-active' : ''), onClick: togglePin, title: ui.pinned ? '取消固定' : '固定到右侧', 'aria-label': ui.pinned ? '取消固定 HUD' : '固定 HUD 到右侧' }, '⌖'),
        React.createElement('button', { type: 'button', className: 'obw-hud-icon-btn', onClick: () => setHudMinimized(true), title: '最小化', 'aria-label': '最小化 AI HUD' }, '−'),
        React.createElement('button', { type: 'button', className: 'obw-hud-icon-btn', onClick: () => toggleHud(false), title: '关闭', 'aria-label': '关闭 AI HUD' }, '×'))),

    React.createElement('div', { className: 'obw-hud-mode-switch', role: 'tablist', 'aria-label': 'HUD 模式' },
      ([['ask', '问 AI'], ['edit', '编辑选区'], ['capture', '快速捕获']] as const).map(([mode, label]) => React.createElement('button', {
        key: mode, type: 'button', role: 'tab', 'aria-selected': ui.mode === mode, className: ui.mode === mode ? 'is-active' : '', disabled: busy,
        onClick: () => patchUi({ mode }),
      }, label))),

    React.createElement('div', { className: 'obw-hud-context-row' },
      React.createElement('label', { className: 'obw-hud-context-toggle' },
        React.createElement('input', { type: 'checkbox', checked: ui.includeContext, onChange: (event: React.ChangeEvent<HTMLInputElement>) => patchUi({ includeContext: event.target.checked }) }),
        React.createElement('span', {}, '附带上下文')),
      React.createElement('select', {
        className: 'obw-hud-scope-select', value: ui.scopeMode,
        onChange: (event: React.ChangeEvent<HTMLSelectElement>) => patchUi({ scopeMode: event.target.value as HudUiState['scopeMode'], includeContext: event.target.value !== 'none' }),
        'aria-label': 'HUD 上下文来源',
      },
        React.createElement('option', { value: 'auto' }, '自动识别'),
        React.createElement('option', { value: 'obsidian', disabled: !externalContext }, 'Obsidian'),
        React.createElement('option', { value: 'workbench', disabled: !workbenchContext }, '工作台笔记'),
        React.createElement('option', { value: 'none' }, '不附带'))),

    React.createElement('div', { className: 'obw-hud-context-pill', title: selectedContext?.path ?? '' },
      React.createElement('span', { className: 'obw-hud-live-dot' + (selectedContext ? ' obw-hud-live-dot-on' : '') }),
      React.createElement('span', { className: 'obw-hud-context-label' }, contextLabel(selectedContext)),
      selectedContext?.selectionText.trim() && React.createElement('span', { className: 'obw-hud-context-count' }, Array.from(selectedContext.selectionText).length + ' 字')),

    ui.mode === 'edit' && React.createElement('div', { className: 'obw-hud-mode-options' },
      React.createElement('label', {}, '操作'),
      React.createElement('select', { value: ui.operation, disabled: busy, onChange: (event: React.ChangeEvent<HTMLSelectElement>) => patchUi({ operation: event.target.value as HudOperation }) },
        OPERATIONS.map((operation) => React.createElement('option', { key: operation, value: operation }, operation))),
      React.createElement('span', { className: hasSelection ? 'obw-hud-selection-ok' : 'obw-hud-selection-missing' }, hasSelection ? '已锁定选区' : '请先在笔记中选择文字')),

    ui.mode === 'capture' && React.createElement('div', { className: 'obw-hud-mode-options obw-hud-capture-options' },
      React.createElement('label', { htmlFor: 'obw-hud-capture-path' }, '目标'),
      React.createElement('input', { id: 'obw-hud-capture-path', value: ui.capturePath, disabled: busy, maxLength: 4096, onChange: (event: React.ChangeEvent<HTMLInputElement>) => patchUi({ capturePath: event.target.value }), 'aria-label': '快速捕获目标路径' })),

    ui.mode === 'ask' && React.createElement('div', { className: 'obw-hud-quick' }, QUICK_PROMPTS.map(([label, prompt]) => React.createElement('button', {
      key: label, type: 'button', className: 'obw-hud-quick-btn', disabled: busy,
      onClick: () => { patchUi({ mode: 'ask' }); setQuestion(prompt); textareaRef.current?.focus() },
    }, label))),

    React.createElement('div', { className: 'obw-hud-answer', 'aria-live': 'polite' },
      request ? React.createElement(React.Fragment, null,
        React.createElement('div', { className: 'obw-hud-question' }, request.question),
        answer && request.intent !== 'capture'
          ? React.createElement('div', { className: 'obw-hud-answer-markdown obw-md' }, React.createElement(MarkdownReader, { content: answer, handlers: EMPTY_HANDLERS, enableAnchors: false }))
          : !proposal && React.createElement('div', { className: 'obw-hud-answer-empty' }, statusLabel(request, clientReady, proposal, ui.mode)),
        citations.length > 0 && React.createElement('div', { className: 'obw-hud-citations' },
          React.createElement('div', { className: 'obw-hud-citations-title' }, '引用来源'),
          citations.map((citation, index) => React.createElement('button', { key: citation.raw + index, type: 'button', className: 'obw-hud-citation', onClick: () => openCitation(citation), title: citation.raw },
            React.createElement('span', {}, '↗'), React.createElement('span', {}, citation.vaultName + '/' + citation.relPath + (citation.startLine ? ' L' + citation.startLine : '')))),
          citationOpened && React.createElement('button', { type: 'button', className: 'obw-hud-text-btn', onClick: () => { readerBack(); setCitationOpened(false) } }, '← 返回原笔记')),
        proposal && React.createElement('div', { className: 'obw-hud-proposal', 'data-proposal-mode': proposal.mode, 'data-proposal-state': proposalDisposition || 'pending' },
          React.createElement('div', { className: 'obw-hud-proposal-head' },
            React.createElement('strong', {}, proposal.reason || proposalModeLabel(proposal)),
            React.createElement('span', {}, proposalModeLabel(proposal) + ' · ' + proposal.path)),
          React.createElement('div', { className: 'obw-hud-proposal-note' }, proposal.mode === 'replace' ? '下方是选区替换 Diff。只有点击“确认写入”才会改动笔记。' : '下方是捕获预览。只有点击“确认写入”才会创建或追加笔记。'),
          proposalDiff(proposal),
          proposalMessage && React.createElement('div', { className: proposalDisposition === 'accepted' ? 'obw-hud-proposal-success' : 'obw-hud-proposal-message' }, proposalMessage),
          !proposalDisposition && React.createElement('div', { className: 'obw-hud-proposal-actions' },
            React.createElement('button', { type: 'button', className: 'obw-hud-proposal-accept', disabled: proposalBusy, onClick: () => { void actOnProposal('accept') } }, proposalBusy ? '处理中…' : '确认写入'),
            React.createElement('button', { type: 'button', className: 'obw-hud-text-btn', disabled: proposalBusy, onClick: () => { void actOnProposal('reject') } }, '放弃'))),
        request.status === 'error' && !proposal && React.createElement('div', { className: 'obw-hud-error' }, request.error || '请求失败。'),
        React.createElement('div', { className: 'obw-hud-result-actions' },
          answer && React.createElement('button', { type: 'button', className: 'obw-hud-text-btn', onClick: () => { void copyAnswer() } }, copyState || '复制回答'),
          request.status === 'queued' && React.createElement('button', { type: 'button', className: 'obw-hud-text-btn', onClick: () => { void cancelHudRequest(request.id).then((result) => result?.request && setRequest(result.request)) } }, '取消排队'),
          ['complete', 'error', 'cancelled'].includes(request.status) && React.createElement('button', { type: 'button', className: 'obw-hud-text-btn', onClick: resetConversation }, '新任务')),
      ) : React.createElement('div', { className: 'obw-hud-empty' },
        React.createElement('div', { className: 'obw-hud-empty-title' }, ui.mode === 'edit' ? '选择文字，先看 Diff 再改写' : ui.mode === 'capture' ? '随手捕获，确认后才写入' : '围绕当前笔记直接提问'),
        React.createElement('div', {}, ui.mode === 'edit' ? '支持改写、精简、扩写、学术化、逻辑检查等操作。' : ui.mode === 'capture' ? '目标不存在时新建，已存在时追加；两种情况都会先显示预览。' : '选区优先；没有选区时附带当前笔记。只有点击发送后，内容才进入模型上下文。'),
        history.length > 0 && React.createElement('div', { className: 'obw-hud-history' },
          React.createElement('div', { className: 'obw-hud-history-title' }, '最近任务'),
          history.slice(0, 3).map((item, index) => React.createElement('button', { key: index, type: 'button', onClick: () => setQuestion(item), title: item }, item))))),

    React.createElement('div', { className: 'obw-hud-composer' },
      React.createElement('div', { className: 'obw-hud-composer-wrap' },
        React.createElement('textarea', {
          ref: textareaRef, value: question, rows: 3, maxLength: 8_000,
          placeholder: ui.mode === 'edit' ? (hasSelection ? '可选：补充改写要求；留空则按所选操作执行…' : '请先在 Obsidian 或工作台笔记中选择文字…') : ui.mode === 'capture' ? '记录灵感、待办或当前选区…' : selectedContext ? '询问当前内容…（输入 / 查看命令）' : '向 AI 提问…（输入 / 查看命令）',
          disabled: busy,
          onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => setQuestion(event.target.value),
          onKeyDown: (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
            if (slashMatches.length && event.key === 'ArrowDown') { event.preventDefault(); setSlashIndex((current) => (current + 1) % slashMatches.length); return }
            if (slashMatches.length && event.key === 'ArrowUp') { event.preventDefault(); setSlashIndex((current) => (current - 1 + slashMatches.length) % slashMatches.length); return }
            if (slashMatches.length && event.key === 'Enter' && !(event.metaKey || event.ctrlKey || event.shiftKey)) { event.preventDefault(); runSlashCommand(slashIndex); return }
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); void send() }
          },
        }),
        slashMatches.length > 0 && React.createElement('div', { className: 'obw-hud-slash-menu', role: 'listbox', 'aria-label': '斜杠命令' },
          slashMatches.map((command, index) => React.createElement('button', { key: command.command, type: 'button', role: 'option', 'aria-selected': index === slashIndex, className: index === slashIndex ? 'is-active' : '', onMouseEnter: () => setSlashIndex(index), onClick: () => runSlashCommand(index) },
            React.createElement('code', {}, command.command), React.createElement('span', {}, command.label))))),
      React.createElement('div', { className: 'obw-hud-composer-foot' },
        React.createElement('span', { className: 'obw-hud-status' + (clientReady || ui.mode === 'capture' ? ' obw-hud-status-ready' : '') }, statusLabel(request, clientReady, proposal, ui.mode)),
        React.createElement('button', { type: 'button', className: 'obw-hud-send', disabled: !canSend, onClick: () => { void send() } }, ui.mode === 'ask' ? '发送 ↵' : '生成 Diff'))),

    React.createElement('button', {
      type: 'button', className: 'obw-hud-resize', title: '拖动调整 HUD 大小', 'aria-label': '调整 HUD 大小',
      onPointerDown: (event: React.PointerEvent) => {
        const rect = panelRef.current?.getBoundingClientRect()
        if (!rect) return
        resizeRef.current = { x: event.clientX, y: event.clientY, width: rect.width, height: rect.height }
        event.currentTarget.setPointerCapture?.(event.pointerId)
        event.preventDefault()
      },
    }),
  )
}
