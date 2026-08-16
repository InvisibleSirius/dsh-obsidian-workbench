/**
 * WorkbenchOverlay：shell.overlay 根组件（root scope）。
 * 渲染左右两个可调宽抽屉 + 悬浮开关；抽屉本身 pointer-events:auto。
 */
import React, { useEffect, useRef } from 'react'
import { useSyncExternalStore } from 'react'
import { getSnapshot, subscribe, toggleLeft, toggleRight, setLeftWidth, setRightWidth, refreshState } from '../store.js'
import { NavPanel } from './NavPanel.js'
import { Reader } from './Reader.js'

function Resizer(props: { side: 'left' | 'right'; current: number; onChange(w: number): void }): React.ReactElement {
  const dragging = React.useRef(false)
  const startX = React.useRef(0)
  const startW = React.useRef(0)

  React.useEffect(() => {
    const onMove = (e: MouseEvent): void => {
      if (!dragging.current) return
      const delta = props.side === 'left' ? e.clientX - startX.current : startX.current - e.clientX
      props.onChange(startW.current + delta)
    }
    const onUp = (): void => {
      dragging.current = false
      document.body.style.userSelect = ''
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    return () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
  }, [props.side])

  return React.createElement('div', {
    className: 'obw-resizer obw-resizer-' + props.side,
    onMouseDown: (e: MouseEvent) => {
      dragging.current = true
      startX.current = e.clientX
      startW.current = props.current
      document.body.style.userSelect = 'none'
    },
  })
}

export function WorkbenchOverlay(): React.ReactElement {
  const snap = useSyncExternalStore(subscribe, getSnapshot)

  // 挂载时拉取 Vault/配置状态（此前无人调用 refreshState，抽屉永远显示“尚未配置 Vault”）
  React.useEffect(() => {
    void refreshState()
  }, [])

  return React.createElement('div', { style: { position: 'fixed', inset: 0, pointerEvents: 'none', zIndex: 1490 } },
    snap.leftOpen && React.createElement('div', {
      className: 'obw-drawer obw-drawer-left',
      style: { width: snap.leftWidth, pointerEvents: 'auto' },
    },
      React.createElement(Resizer, { side: 'left', current: snap.leftWidth, onChange: setLeftWidth }),
      React.createElement(NavPanel),
    ),
    snap.rightOpen && React.createElement('div', {
      className: 'obw-drawer obw-drawer-right',
      style: { width: snap.rightWidth, pointerEvents: 'auto' },
    },
      React.createElement(Resizer, { side: 'right', current: snap.rightWidth, onChange: setRightWidth }),
      React.createElement(Reader),
    ),
    !snap.leftOpen && React.createElement('button', {
      className: 'obw-toggle obw-toggle-left',
      style: { pointerEvents: 'auto' },
      title: '打开 Obsidian 笔记导航',
      onClick: () => toggleLeft(true),
    }, '笔记'),
    !snap.rightOpen && React.createElement('button', {
      className: 'obw-toggle obw-toggle-right',
      style: { pointerEvents: 'auto' },
      title: '打开笔记阅读器',
      onClick: () => toggleRight(true),
    }, '阅读'),
  )
}
