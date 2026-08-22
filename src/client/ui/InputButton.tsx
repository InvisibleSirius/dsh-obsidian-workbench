/**
 * InputButton：conversation.input.left 小按钮（session scope）。
 * 打开/关闭左侧导航；消费 root scope 的统一命令
 * pendingAskWithContext（提问 + 上下文同一条命令）/ pendingAiAction
 * （持有 sessionId 与 inputActions）。
 * AI 操作只填充用户可见意图，结构化请求走隐藏会话上下文，绝不直接写文件。
 */
import React, { useEffect } from 'react'
import { useSyncExternalStore } from 'react'
import { claimHudRequest, markHudSubmitted, pendingHudRequest, queueAiAction, touchHudClient } from '../api.js'
import { getSnapshot, subscribe, toggleLeft, takeAskWithContext, takePendingAiAction, addContext, refreshContext, setActiveSessionId, setAiRequestPhase } from '../store.js'


interface Props {
  sessionId?: string
  inputActions?: { setDraft(text: string): void; submit(): void }
  useInput?: <T>(selector: (state: { draft?: string; phase?: string }) => T) => T
  useSession?: <T>(selector: (state: { running?: boolean; removed?: boolean }) => T) => T
}

export function InputButton(props: Props): React.ReactElement {
  const snap = useSyncExternalStore(subscribe, getSnapshot)
  const [hudSubmission, setHudSubmission] = React.useState<{ requestId: string; question: string } | null>(null)
  const inputState = props.useInput
    ? props.useInput((state) => ({ draft: state.draft ?? '', phase: state.phase ?? '' }))
    : { draft: '', phase: '' }
  const sessionState = props.useSession
    ? props.useSession((state) => ({ running: state.running === true, removed: state.removed === true }))
    : { running: false, removed: false }

  useEffect(() => {
    if (!props.sessionId) return
    void refreshContext(props.sessionId)
  }, [props.sessionId])

  useEffect(() => {
    const timer = window.setInterval(() => {
      // 消费 root scope 统一命令（Reader 发起）：先注入上下文，成功后再填提问，
      // 单槽原子出队 —— 不存在“提问已填充但上下文尚未注入”的竞态。
      const ask = takeAskWithContext()
      if (ask && props.sessionId) {
        setActiveSessionId(props.sessionId)
        void addContext(props.sessionId, ask.contextItems, snap.state?.activeVaultId ?? '').then((res) => {
          if (!res.ok) {
            console.warn('[obsidian-workbench] 加入上下文失败：' + (res.message ?? ''))
          }
          // question 为空 = 只加入上下文（如“加入上下文”按钮），不填输入框。
          if (ask.question && props.inputActions) {
            let question = ask.question
            if (ask.withSelection && snap.selectionText) {
              question = ask.question + '\n\n（选中文本已作为上下文加入，见上方 chips）'
            }
            props.inputActions.setDraft(question)
          }
        })
      }
      // AI 编辑操作：隐藏结构化信封走 Context Bus，composer 只填自然语言意图。
      const aiAction = takePendingAiAction()
      if (aiAction && props.inputActions && props.sessionId) {
        setActiveSessionId(props.sessionId)
        void queueAiAction(props.sessionId, {
          requestId: aiAction.requestId,
          visibleText: aiAction.visibleText,
          operation: aiAction.operation,
          vaultId: aiAction.vaultId,
          path: aiAction.path,
          selectionText: aiAction.selection,
          startLine: aiAction.line,
          expectedHash: aiAction.expectedHash,
          customInstruction: aiAction.customInstruction,
          selectionStart: aiAction.selectionStart,
          selectionEnd: aiAction.selectionEnd,
        }).then((res) => {
          if (!res || !res.ok) {
            setAiRequestPhase('cancelled')
            console.warn('[obsidian-workbench] 隐藏 AI 编辑上下文注入失败：' + (res?.message ?? ''))
            return
          }
          setAiRequestPhase('prepared')
          props.inputActions?.setDraft(aiAction.visibleText)
        }).catch((error) => {
          setAiRequestPhase('cancelled')
          console.warn('[obsidian-workbench] 隐藏 AI 编辑上下文注入失败：' + String((error as Error)?.message ?? error))
        })
      }
    }, 250)
    return () => window.clearInterval(timer)
  }, [props.sessionId, props.inputActions, snap.selectionText, snap.state?.activeVaultId])

  // HUD broker consumer. It never overwrites a user's existing draft and waits
  // for an idle session before atomically claiming a queued HUD question.
  useEffect(() => {
    if (!props.sessionId || !props.inputActions) return
    let stopped = false
    let polling = false
    const heartbeat = (): void => {
      void touchHudClient(props.sessionId ?? '', sessionState.running, !!inputState.draft.trim()).catch(() => {})
    }
    const poll = async (): Promise<void> => {
      if (stopped || polling || hudSubmission || sessionState.running || sessionState.removed || inputState.draft.trim()) return
      if (snap.pendingAskWithContext || snap.pendingAiAction) return
      polling = true
      try {
        const pending = await pendingHudRequest()
        const requestId = pending?.request?.id
        if (!requestId || stopped) return
        const claimed = await claimHudRequest(requestId, props.sessionId ?? '')
        if (!claimed?.ok || stopped) return
        setActiveSessionId(props.sessionId ?? '')
        await refreshContext(props.sessionId ?? '')
        const question = String(claimed.question ?? '')
        setHudSubmission({ requestId, question })
        props.inputActions?.setDraft(question)
      } catch {
        /* the next polling tick retries queued requests */
      } finally {
        polling = false
      }
    }
    heartbeat()
    void poll()
    const heartbeatTimer = window.setInterval(heartbeat, 2_000)
    const pollTimer = window.setInterval(() => { void poll() }, 700)
    return () => {
      stopped = true
      window.clearInterval(heartbeatTimer)
      window.clearInterval(pollTimer)
    }
  }, [props.sessionId, props.inputActions, inputState.draft, sessionState.running, sessionState.removed, snap.pendingAskWithContext, snap.pendingAiAction, hudSubmission])

  // setDraft is accepted by the input machine before React publishes the new
  // InputState.  Submit only after the selector hook observes the exact HUD
  // question; this is the same state that drives the visible composer.
  useEffect(() => {
    if (!hudSubmission || !props.sessionId || !props.inputActions) return
    if (sessionState.running || sessionState.removed || inputState.draft !== hudSubmission.question) return
    let cancelled = false
    void markHudSubmitted(hudSubmission.requestId, props.sessionId).then((result) => {
      if (cancelled) return
      if (!result?.ok) {
        console.warn('[obsidian-workbench] HUD 提交确认失败：' + (result?.message ?? ''))
        setHudSubmission(null)
        return
      }
      props.inputActions?.submit()
      setHudSubmission(null)
    }).catch((error) => {
      if (cancelled) return
      console.warn('[obsidian-workbench] HUD 提交确认失败：' + String((error as Error)?.message ?? error))
      setHudSubmission(null)
    })
    return () => { cancelled = true }
  }, [hudSubmission, props.sessionId, props.inputActions, inputState.draft, sessionState.running, sessionState.removed])

  return React.createElement('button', {
    type: 'button',
    title: '打开 Obsidian 笔记导航（' + snap.contextEntries.length + ' 段上下文待注入）',
    onClick: () => toggleLeft(),
    style: {
      height: 26,
      padding: '0 8px',
      borderRadius: 8,
      border: '1px solid transparent',
      background: 'none',
      color: 'var(--dsw-alias-label-secondary, #ccc)',
      cursor: 'pointer',
      fontSize: 13,
      display: 'inline-flex',
      alignItems: 'center',
      gap: 4,
    },
  }, snap.contextEntries.length > 0 ? '📚' + snap.contextEntries.length : '📚')
}
