/**
 * BacklinksPanel：反向链接（辅助栏 Tab）。
 * 点击跳转到引用来源笔记；展示 citation 与上下文片段。
 */
import React from 'react'
import { IconLink } from './Icons.js'
import { openNoteInReader } from '../store.js'
import type { NoteDocument, BacklinkView as BacklinkEntry } from './useNoteDocument.js'

export function BacklinksPanel(props: { doc: NoteDocument }): React.ReactElement {
  const { doc } = props
  const raw = doc.raw
  const links: BacklinkEntry[] = doc.backlinks

  if (!raw || links.length === 0) {
    return React.createElement('div', { className: 'obw-aside-empty' },
      React.createElement('span', { className: 'obw-aside-empty-icon' }, React.createElement(IconLink, {})),
      React.createElement('span', {}, '还没有笔记引用本篇。'),
    )
  }

  return React.createElement('div', { className: 'obw-backlinks' },
    React.createElement('div', { className: 'obw-backlinks-head' }, '反向链接 · ' + links.length),
    React.createElement('div', { className: 'obw-backlinks-list' },
      links.map((l, i) => React.createElement('div', {
        key: l.path + ':' + l.line + ':' + i,
        className: 'obw-backlink-card',
        role: 'button',
        tabIndex: 0,
        title: l.citation,
        onClick: () => raw && openNoteInReader({
          vaultId: raw.vaultId,
          vaultName: raw.vaultName,
          relPath: l.path,
          startLine: l.line,
        }),
        onKeyDown: (e) => { if (e.key === 'Enter') raw && openNoteInReader({ vaultId: raw.vaultId, vaultName: raw.vaultName, relPath: l.path, startLine: l.line }) },
      },
        React.createElement('div', { className: 'obw-backlink-meta' },
          React.createElement('span', { className: 'obw-backlink-path' }, l.path + (l.heading ? ' # ' + l.heading : '')),
          React.createElement('span', { className: 'obw-backlink-line' }, 'L' + l.line),
        ),
        React.createElement('div', { className: 'obw-backlink-snippet' }, l.display || l.kind),
      )),
    ),
  )
}
