/**
 * PropertiesTab：辅助栏“属性”Tab。复用 Markdown 的 PropertiesPanel（可折叠 + 原始 YAML）。
 */
import React from 'react'
import { PropertiesPanel } from '../markdown/PropertiesPanel.js'
import type { NoteDocument } from './useNoteDocument.js'

export function PropertiesTab(props: { doc: NoteDocument }): React.ReactElement {
  const raw = props.doc.raw
  if (!raw) return React.createElement('div', { className: 'obw-aside-empty' }, '暂无内容。')
  return React.createElement('div', { className: 'obw-aside-properties' },
    React.createElement(PropertiesPanel, { content: raw.content }),
  )
}
