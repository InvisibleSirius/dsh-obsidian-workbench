/**
 * AiSelectionToolbar：选区附近的小型浮动 AI 工具栏（Gate 4A）。
 * - 阅读模式（window selection）与编辑模式（CodeMirror 选区）共用；
 * - 高频操作直接显示，其余操作收入“更多”，保持工具栏紧凑；
 * - 点击外部或 Esc 关闭；按钮具有明确的操作语义，便于键盘与验收脚本使用；
 * - 有未保存修改时只保留“询问”，所有会创建 Proposal 的操作均禁用。
 */
import React, { useEffect, useRef, useState } from 'react'
import { IconBot, IconMore } from './Icons.js'

export interface ToolbarRect {
  top: number
  left: number
  height: number
}

/** 工具栏允许占用的文档正文矩形（视口坐标），避免穿过 header/composer。 */
export interface ToolbarBounds {
  top: number
  left: number
  right: number
  bottom: number
}

export interface AiSelectionToolbarProps {
  /** 选区文本（非空才显示）。 */
  selection: string
  /** 选区坐标（视口坐标）。 */
  rect: ToolbarRect | null
  /** 限制在当前文档正文轨道内；缺省退回视口边距。 */
  bounds?: ToolbarBounds
  /** 是否有未保存修改（编辑模式 AI 操作将被拒）。 */
  dirty?: boolean
  /** 选区来源，供视觉/浏览器验收记录。 */
  source?: 'reading' | 'editing' | 'split'
  onAction: (operation: string) => void
  onCustom: (instruction: string) => void
  onClose: () => void
}

const PRIMARY_OPS = ['询问', '改写', '精简', '扩写']
const MORE_OPS = ['学术化', '补充论证', '解释', '提取要点', '检查逻辑', '自定义指令']

function ToolbarButton(props: { label: string; operation?: string; disabled?: boolean; primary?: boolean; onClick(): void }): React.ReactElement {
  return React.createElement('button', {
    type: 'button',
    className: 'obw-ai-tb-btn' + (props.primary ? ' obw-ai-tb-btn-primary' : '') + (props.disabled ? ' obw-ai-tb-btn-disabled' : ''),
    'data-ai-operation': props.operation ?? props.label,
    disabled: props.disabled,
    title: props.disabled ? '有未保存修改：先保存或放弃' : undefined,
    onClick: props.onClick,
  }, props.label)
}

export function AiSelectionToolbar(props: AiSelectionToolbarProps): React.ReactElement | null {
  const { selection, rect, bounds, dirty, source, onAction, onCustom, onClose } = props
  const [more, setMore] = useState(false)
  const [custom, setCustom] = useState('')
  const ref = useRef<HTMLDivElement | null>(null)

  // 关闭交互：外部点击 / Esc。Hooks 必须在条件返回之前声明，避免选区清空时改变调用顺序。
  useEffect(() => {
    if (!selection || !rect) return
    const onMouseDown = (e: MouseEvent): void => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose()
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' && e.code !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      onClose()
    }
    window.addEventListener('mousedown', onMouseDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onMouseDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [selection, rect, onClose])

  useEffect(() => {
    setMore(false)
    setCustom('')
  }, [selection])

  if (!selection || !rect) return null

  const toolbarWidth = more ? 360 : 320
  const estimatedHeight = more ? 340 : 42
  const viewportBounds: ToolbarBounds = {
    top: 8,
    left: 8,
    right: window.innerWidth - 8,
    bottom: window.innerHeight - 8,
  }
  const frame = bounds ?? viewportBounds
  const topBound = Math.max(8, frame.top)
  const leftBound = Math.max(8, frame.left)
  const rightBound = Math.min(window.innerWidth - 8, Math.max(leftBound + 180, frame.right))
  const bottomBound = Math.min(window.innerHeight - 8, Math.max(topBound + 42, frame.bottom))
  const availableWidth = Math.max(180, rightBound - leftBound)
  const width = Math.min(toolbarWidth, availableWidth)
  const below = rect.top + rect.height + 8
  const above = rect.top - estimatedHeight - 8
  const canBelow = below + estimatedHeight <= bottomBound
  const canAbove = above >= topBound
  const preferredTop = canBelow ? below : canAbove ? above : rect.top
  const maxTop = Math.max(topBound, bottomBound - estimatedHeight)
  const top = Math.min(Math.max(preferredTop, topBound), maxTop)
  const left = Math.min(Math.max(rect.left, leftBound), Math.max(leftBound, rightBound - width))

  const trigger = (op: string): void => {
    onClose()
    onAction(op)
  }

  const submitCustom = (): void => {
    const instruction = custom.trim()
    if (!instruction || dirty) return
    onClose()
    onCustom(instruction)
    setCustom('')
  }

  return React.createElement('div', {
    ref,
    className: 'obw-ai-toolbar' + (more ? ' obw-ai-toolbar-more' : ''),
    style: { top, left },
    role: 'toolbar',
    'aria-label': 'AI 操作',
    'data-selection-length': String(selection.length),
    'data-selection-source': source ?? 'unknown',
  },
    React.createElement('div', { className: 'obw-ai-toolbar-handle' },
      React.createElement(IconBot, { size: 13 }),
      React.createElement('span', { className: 'obw-ai-toolbar-label' }, 'AI · ' + selection.length + ' 字'),
    ),
    React.createElement('div', { className: 'obw-ai-toolbar-actions' },
      PRIMARY_OPS.map((op) => React.createElement(ToolbarButton, {
        key: op,
        label: op,
        operation: op,
        primary: op === '询问',
        disabled: dirty && op !== '询问',
        onClick: () => trigger(op),
      })),
      React.createElement('button', {
        type: 'button',
        className: 'obw-ai-tb-btn obw-ai-more-toggle',
        'data-ai-operation': '更多',
        'aria-label': more ? '收起更多 AI 操作' : '更多 AI 操作',
        'aria-haspopup': 'menu',
        'aria-expanded': more,
        title: more ? '收起更多 AI 操作' : '更多 AI 操作',
        onClick: () => setMore(!more),
      }, React.createElement(IconMore, { size: 14 })),
    ),
    more && React.createElement('div', { className: 'obw-ai-toolbar-more-panel', role: 'menu', 'aria-label': '更多 AI 操作' },
      MORE_OPS.map((op) => op === '自定义指令'
        ? React.createElement('div', { key: op, className: 'obw-ai-toolbar-custom', role: 'group', 'aria-label': op },
          React.createElement('input', {
            className: 'obw-input obw-ai-toolbar-custom-input',
            value: custom,
            placeholder: '自定义指令…',
            'aria-label': '自定义 AI 指令',
            disabled: !!dirty,
            onChange: (e: React.ChangeEvent<HTMLInputElement>) => setCustom(e.target.value),
            onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => { if (e.key === 'Enter') submitCustom() },
          }),
          React.createElement(ToolbarButton, { label: '执行', operation: '自定义指令', primary: true, disabled: !!dirty || !custom.trim(), onClick: submitCustom }))
        : React.createElement('button', {
          key: op,
          type: 'button',
          role: 'menuitem',
          className: 'obw-ai-tb-more-item' + (dirty ? ' obw-ai-tb-btn-disabled' : ''),
          'data-ai-operation': op,
          disabled: !!dirty,
          onClick: () => trigger(op),
        }, op)),
    ),
    dirty && React.createElement('div', { className: 'obw-ai-toolbar-warn', role: 'status' }, '有未保存修改：先保存或放弃，才能生成修改建议。'),
  )
}
