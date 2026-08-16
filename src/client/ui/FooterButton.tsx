/**
 * FooterButton：sidebar.footer.action 侧栏底部入口（root scope，owner.wide）。
 */
import React from 'react'
import { toggleLeft } from '../store.js'

export function FooterButton(props: { wide?: boolean }): React.ReactElement {
  return React.createElement('button', {
    type: 'button',
    className: 'obw-btn',
    title: '打开 Obsidian 笔记导航',
    style: props.wide ? { height: 30, display: 'inline-flex', alignItems: 'center', gap: 6 } : { width: 32, height: 32, borderRadius: '50%', padding: 0 },
    onClick: () => toggleLeft(),
  }, props.wide ? '📚 笔记' : '📚')
}
