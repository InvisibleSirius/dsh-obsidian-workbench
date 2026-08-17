/**
 * CitationsTail：conversation.chat.turnTail 链式条目。
 * 每轮收尾消息中出现 [vault:...] 引用时，在消息下方渲染可点击来源卡片：
 * 点击 → 打开阅读器并定位到 heading/行。底层引用 token 原样保留（可追溯）。
 */
import React from 'react'
import { extractCitations } from '../../shared/citations.js'
import { openNoteAt } from '../store.js'
import { apiGet, enc } from '../api.js'

interface TurnTailOwner {
  turn?: { data?: { get?(key: string): { text?: string } | undefined } }
  seq?: number
}

/** 事件累计定义：turn/start 起始，assistant/message 累加文本。 */
export const citationsDefinition = {
  kind: 'obsidianCitations',
  match(event: { type: string; data?: { turn?: unknown } }): { id: string; role: 'start' | 'update' } | null {
    if (event.type === 'turn/start') return { id: String(event.data?.turn ?? ''), role: 'start' }
    if (event.type === 'assistant/message') return { id: String(event.data?.turn ?? ''), role: 'update' }
    return null
  },
  start(_context: unknown, match: { event: { type: string; data: { turn: unknown } } }): { turn: unknown; text: string } {
    if (match.event.type !== 'turn/start') throw new Error('obsidianCitations start requires turn/start')
    return { turn: match.event.data.turn, text: '' }
  },
  update(context: { state: { turn: unknown; text: string } }, match: { event: { type: string; data: { message?: { content?: { type?: string; text?: string }[] } } } }): { turn: unknown; text: string } {
    if (match.event.type !== 'assistant/message') return context.state
    const parts = (match.event.data.message?.content ?? [])
      .filter((b) => b && (b.type === 'text' || typeof (b as { text?: string }).text === 'string'))
      .map((b) => String((b as { text?: string }).text ?? ''))
    return { turn: context.state.turn, text: context.state.text + '\n' + parts.join('\n') }
  },
  buildLocationData(context: { state: { turn: unknown; text: string } | undefined }, scope: string): { kind: 'turn'; turn: unknown; key: string; value: { text: string } } | null {
    if (scope !== 'turn' || context.state === undefined) return null
    return { kind: 'turn', turn: context.state.turn, key: 'obsidianCitations', value: { text: context.state.text } }
  },
}

/** chain 选择器：收尾文本含 [vault:...] 才挂载。 */
export function selectVaultCitations(owner: TurnTailOwner): { citations: ReturnType<typeof extractCitations>; vaults: string[] } | null {
  const data = owner.turn?.data?.get?.('obsidianCitations')
  const text = data?.text ?? ''
  const citations = extractCitations(text)
  if (!citations.length) return null
  return { citations, vaults: [] }
}

/**
 * chain 组件：selector 返回的 matched 值由框架作为 `matched` prop 注入。
 * 注意：renderSlotChain 的 entry.select(ownerProps) 结果即 matched，
 * 组件从 props.matched.citations 读取（此前误读 props.citations 导致永不渲染 —— Gate 5 修复）。
 */
export function CitationsTail(props: { matched?: { citations: ReturnType<typeof extractCitations> } }): React.ReactElement | null {
  const citations = props.matched?.citations ?? []
  if (!citations.length) return null

  const open = (c: ReturnType<typeof extractCitations>[number]): void => {
    // 通过 host 解析 vault 名 → id
    void apiGet('/obsidian-workbench/state').then((state) => {
      const vault = (state?.vaults ?? []).find((v: { name: string }) => v.name === c.vaultName)
      if (!vault) {
        console.warn('[obsidian-workbench] 找不到 Vault：' + c.vaultName)
        return
      }
      openNoteAt(vault.id, vault.name, c.relPath, c.heading, c.startLine, c.endLine)
    }).catch(() => {})
  }

  return React.createElement('div', { style: { margin: '2px 0 8px' } },
    citations.map((c, i) => React.createElement('div', { key: c.raw + i, className: 'obw-cite' },
      React.createElement('span', {}, '📎'),
      React.createElement('span', { className: 'obw-cite-path', title: c.raw }, c.vaultName + '/' + c.relPath + (c.heading ? '#' + c.heading : '') + (c.startLine ? ' L' + c.startLine + (c.endLine && c.endLine !== c.startLine ? '-' + c.endLine : '') : '')),
      React.createElement('button', { className: 'obw-btn', style: { fontSize: 11, padding: '1px 8px' }, onClick: () => open(c) }, '打开'),
    )),
  )
}
