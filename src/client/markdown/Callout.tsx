/**
 * Callout 组件（Gate 2 / alpha.3 重构）：Obsidian `> [!TYPE]` 的受控渲染。
 * 结构固定为三段：icon / title / content，全部通过 CSS tokens 取色，
 * 明暗两套 token（--callout-*-bg/border/title/text），不再依赖简单 blockquote 样式。
 * 无标题时显示类型默认标签（与 Obsidian 一致）。
 */
import React from 'react'
import { calloutClass, calloutIcon, calloutLabel, splitCalloutChildren } from './callout-core.js'

export interface CalloutProps {
  'data-callout-type'?: string
  'data-callout-title'?: string
  'data-callout-has-title'?: string
  children?: React.ReactNode
}

/**
 * 渲染一个 Callout：
 * - head：icon + title（标题行内 Markdown 已由 remark 插件保留为子节点，原样渲染）；
 * - content：正文子节点。
 */
export function Callout(props: CalloutProps): React.ReactElement {
  const type = calloutClass(props['data-callout-type'] ?? 'note')
  const children = props.children
  const normalized = React.Children.toArray(children)
  const { head, body } = splitCalloutChildren<React.ReactNode>(normalized)
  const hasHead = head.length > 0
  const attrTitle = props['data-callout-title']
  const fallbackTitle = attrTitle && attrTitle.trim() ? attrTitle : calloutLabel(type)

  return React.createElement('div', {
    className: 'obw-callout obw-callout-' + type,
    role: 'note',
    'data-callout-type': type,
  },
    React.createElement('div', { className: 'obw-callout-head' },
      React.createElement('span', { className: 'obw-callout-icon', 'aria-hidden': true }, calloutIcon(type)),
      React.createElement('span', { className: 'obw-callout-title' },
        hasHead ? head : fallbackTitle,
      ),
    ),
    React.createElement('div', { className: 'obw-callout-content' }, body),
  )
}

export { calloutClass, calloutIcon, calloutLabel, splitCalloutChildren } from './callout-core.js'
export type { CalloutKind } from './callout-core.js'
