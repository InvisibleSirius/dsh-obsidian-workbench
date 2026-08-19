/**
 * ContextDock：conversation.input.dock 上下文 chips 全宽行（session scope）。
 * 显示将注入的笔记片段：来源、范围、字符数、截断标记；支持移除与清空；预算条。
 */
import React, { useEffect } from 'react'
import { useSyncExternalStore } from 'react'
import { getSnapshot, subscribe, removeContext, clearContext, refreshContext } from '../store.js'

interface Props {
  sessionId?: string
}

export function ContextDock(props: Props): React.ReactElement {
  const snap = useSyncExternalStore(subscribe, getSnapshot)

  useEffect(() => {
    const sessionId = props.sessionId
    if (!sessionId) return
    void refreshContext(sessionId)
    const timer = window.setInterval(() => {
      void refreshContext(sessionId)
    }, 5000)
    return () => window.clearInterval(timer)
  }, [props.sessionId])

  if (!props.sessionId || snap.contextEntries.length === 0) return React.createElement('div')

  const visibleEntries = snap.contextEntries
    .map((entry, index) => ({ entry, index }))
    .filter(({ entry }) => !entry.hidden)
  const hiddenCount = snap.contextEntries.length - visibleEntries.length
  const total = snap.contextTotal
  const budget = snap.contextBudget || 24000
  const over = total > budget
  const pct = Math.min(100, Math.round((total / budget) * 100))

  return React.createElement('div', { className: 'obw-chipbar' },
    React.createElement('span', {
      className: 'obw-budget' + (over ? ' obw-budget-over' : ''),
      title: '本轮模型上下文预览：以下内容将在你的下一条消息前注入模型',
    }, '📚 上下文 ' + total + '/' + budget + ' 字符（' + pct + '%）' + (hiddenCount ? ' · 已准备 ' + hiddenCount + ' 个 AI 请求' : '')), 
    React.createElement('div', {
      style: { width: 60, height: 4, borderRadius: 2, background: 'rgba(128,128,128,.2)', overflow: 'hidden' },
    }, React.createElement('div', {
      style: { width: pct + '%', height: '100%', background: over ? 'var(--dsw-alias-state-warn-primary, #d29922)' : 'var(--dsw-alias-brand-primary, #79a9ff)' },
    })),
    visibleEntries.map(({ entry, index }) => React.createElement('span', { key: entry.citation + index, className: 'obw-chip', title: entry.citation },
      React.createElement('span', { className: 'obw-chip-name' },
        entry.relPath + (entry.heading ? '#' + entry.heading : '') +
        (entry.kind === 'selection' ? '（选中文本）' : entry.kind === 'section' ? '（片段）' : '（全文）') +
        ' · ' + entry.chars + ' 字符' + (entry.truncated ? ' · 已截断' : '')),
      React.createElement('span', { className: 'obw-chip-x', title: '移除', onClick: () => void removeContext(props.sessionId as string, index) }, '×'),
    )),
    React.createElement('button', {
      className: 'obw-btn',
      style: { fontSize: 11, padding: '1px 8px' },
      onClick: () => void clearContext(props.sessionId as string),
    }, '清空'),
  )
}
