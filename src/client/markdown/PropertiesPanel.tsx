/**
 * PropertiesPanel：Frontmatter 的可折叠「属性」区域（Gate 1C）。
 * - 默认折叠，标题「属性」+ key 计数；
 * - key/value 两栏；数组显示为 chips；对象可展开；
 * - 「查看原始 YAML」入口；不修改原始内容。
 */
import React, { useState } from 'react'
import { parseFrontmatterProperties, type PropertyEntry } from './frontmatter.js'

function PropertyRow(props: { entry: PropertyEntry }): React.ReactElement {
  const { entry } = props
  const [open, setOpen] = useState(false)
  let valueNode: React.ReactNode
  if (entry.value.kind === 'list') {
    valueNode = React.createElement('span', { className: 'obw-prop-chips' },
      entry.value.values.map((v, i) => React.createElement('span', { key: i, className: 'obw-prop-chip' }, v)),
    )
  } else if (entry.value.kind === 'object') {
    valueNode = React.createElement('div', { className: 'obw-prop-object' },
      React.createElement('div', { className: 'obw-prop-object-toggle', onClick: () => setOpen(!open), role: 'button', tabIndex: 0 },
        React.createElement('span', {}, open ? '▾' : '▸'),
        React.createElement('span', { className: 'obw-prop-object-label' }, '对象 · ' + entry.value.entries.length + ' 字段'),
      ),
      open && React.createElement('div', { className: 'obw-prop-object-body' },
        entry.value.entries.map((e, i) => React.createElement('div', { key: i, className: 'obw-prop-object-row' },
          React.createElement('span', { className: 'obw-prop-key' }, e.key),
          React.createElement('span', { className: 'obw-prop-object-val' }, e.value || '—'),
        )),
      ),
    )
  } else if (entry.value.kind === 'scalar') {
    valueNode = React.createElement('span', { className: 'obw-prop-scalar' }, entry.value.value)
  } else {
    valueNode = React.createElement('span', { className: 'obw-prop-empty-val' }, '—')
  }
  return React.createElement('div', { className: 'obw-prop-row', 'data-key': entry.key },
    React.createElement('div', { className: 'obw-prop-key' }, entry.key),
    React.createElement('div', { className: 'obw-prop-val' }, valueNode),
  )
}

export function PropertiesPanel(props: { content: string }): React.ReactElement {
  const [collapsed, setCollapsed] = useState(true)
  const [rawOpen, setRawOpen] = useState(false)
  const parsed = parseFrontmatterProperties(props.content)
  if (!parsed.hasFrontmatter) return React.createElement(React.Fragment)

  const toggleLabel = collapsed ? '▸ 显示属性' : '▾ 收起属性'
  return React.createElement('div', { className: 'obw-properties' },
    React.createElement('div', { className: 'obw-properties-head', onClick: () => setCollapsed(!collapsed), role: 'button', tabIndex: 0 },
      React.createElement('span', { className: 'obw-properties-title' }, '属性'),
      React.createElement('span', { className: 'obw-properties-count' }, parsed.entries.length + ' 项'),
      React.createElement('span', { className: 'obw-properties-toggle' }, toggleLabel),
    ),
    !collapsed && React.createElement('div', { className: 'obw-properties-body' },
      parsed.entries.length === 0
        ? React.createElement('div', { className: 'obw-prop-empty' }, '（无属性）')
        : parsed.entries.map((e) => React.createElement(PropertyRow, { key: e.key, entry: e })),
      React.createElement('div', { className: 'obw-properties-raw-toggle' },
        React.createElement('button', { className: 'obw-btn obw-btn-ghost', onClick: () => setRawOpen(!rawOpen) }, rawOpen ? '收起原始 YAML' : '查看原始 YAML'),
      ),
      rawOpen && React.createElement('pre', { className: 'obw-properties-raw' },
        '---\n' + parsed.rawLines.join('\n') + '\n---'),
    ),
  )
}
