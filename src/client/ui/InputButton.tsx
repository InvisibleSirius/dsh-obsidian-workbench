/**
 * InputButton：conversation.input.left 小按钮（session scope）。
 * 打开/关闭左侧导航；消费 root scope 的 pendingAsk / pendingContextAdd（持有 sessionId 与 inputActions）。
 */
import React, { useEffect } from 'react'
import { useSyncExternalStore } from 'react'
import { getSnapshot, subscribe, toggleLeft, takePendingAsk, takePendingContextAdd, addContext, refreshContext } from '../store.js'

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
      // 消费 root scope 请求（Reader 发起）
      const ask = takePendingAsk()
      if (ask && props.inputActions) {
        let question = ask.question
        if (ask.withSelection && snap.selectionText) {
          question = ask.question + '\n\n（选中文本已作为上下文加入，见上方 chips）'
        }
        props.inputActions.setDraft(question)
      }
      const add = takePendingContextAdd()
      if (add && props.sessionId) {
        void addContext(props.sessionId, add.items, snap.state?.activeVaultId ?? '').then((res) => {
          if (!res.ok) {
            console.warn('[obsidian-workbench] 加入上下文失败：' + (res.message ?? ''))
          }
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
