/**
 * InputButton：conversation.input.left 小按钮（session scope）。
 * 打开/关闭左侧导航；消费 root scope 的统一命令
 * pendingAskWithContext（提问 + 上下文同一条命令）/ pendingAiAction
 * （持有 sessionId 与 inputActions）。
 * AI 操作只填充用户可见意图，结构化请求走隐藏会话上下文，绝不直接写文件。
 */
import React, { useEffect } from 'react'
import { useSyncExternalStore } from 'react'
import { queueAiAction } from '../api.js'
import { getSnapshot, subscribe, toggleLeft, takeAskWithContext, takePendingAiAction, addContext, refreshContext, setActiveSessionId, setAiRequestPhase } from '../store.js'


interface Props {
  sessionId?: string
  inputActions?: { setDraft(text: string): void }
}

export function InputButton(props: Props): React.ReactElement {
  const snap = useSyncExternalStore(subscribe, getSnapshot)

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
