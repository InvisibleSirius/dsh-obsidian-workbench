/**
 * WorkbenchOverlay：shell.overlay 根组件（root scope）。
 * 渲染左右两个可调宽抽屉 + 悬浮开关；右抽屉 = DocumentWorkspace（文档工作区）。
 * Focus 模式下 DocumentWorkspace 全屏悬浮覆盖对话区，但保留 Esc 退出。
 */
import React, { useEffect, useRef } from 'react'
import { useSyncExternalStore } from 'react'
import { getSnapshot, subscribe, toggleLeft, toggleRight, setLeftWidth, setRightWidth, setLayoutDragging, refreshState } from '../store.js'
import { useDockInsets } from '../layout/useDockInsets.js'
import { NavPanel } from './NavPanel.js'
import { DocumentWorkspace } from '../document/DocumentWorkspace.js'
import { HudSurface } from './Hud.js'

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
      setLayoutDragging(false)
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
      setLayoutDragging(true)
      startX.current = e.clientX
      startW.current = props.current
      document.body.style.userSelect = 'none'
    },
  })
}

/** Always-visible edge handle; unlike the document header close action this also exists in empty state. */
function RightCollapseHandle(): React.ReactElement {
  return React.createElement('button', {
    type: 'button',
    className: 'obw-drawer-collapse obw-drawer-collapse-right',
    title: '向右收起笔记栏',
    'aria-label': '向右收起笔记栏',
    onClick: () => toggleRight(false),
  }, React.createElement('span', { 'aria-hidden': true }, '›'))
}

export function WorkbenchOverlay(): React.ReactElement {
  const snap = useSyncExternalStore(subscribe, getSnapshot)
  const layout = useDockInsets(snap)
  const wasMedium = useRef(false)

  // 进入中等宽度时收起已经打开的 dock；用户随后仍可手动打开临时覆盖式导航。
  useEffect(() => {
    const enteredMedium = layout.medium && !wasMedium.current
    wasMedium.current = layout.medium
    if (enteredMedium && snap.leftOpen) toggleLeft(false)
  }, [layout.medium])

  // 挂载时拉取 Vault/配置状态
  React.useEffect(() => {
    void refreshState()
  }, [])

  return React.createElement('div', {
    className: 'obw-overlay',
    'data-obw-layout-state': layout.state,
    'data-obw-narrow': layout.narrow || undefined,
    style: { position: 'absolute', inset: 0, pointerEvents: 'none' },
  },
    layout.leftPanelVisible && React.createElement('div', {
      className: 'obw-drawer obw-drawer-left' + (layout.leftPanelOverlay ? ' obw-drawer-transient' : ''),
    },
      React.createElement(Resizer, { side: 'left', current: snap.leftWidth, onChange: setLeftWidth }),
      React.createElement(NavPanel),
    ),
    // Docked：文档轨道已由 Layout Bridge 从 Conversation Column 中扣除。
    snap.rightOpen && !snap.focused && !layout.mobileDocument && React.createElement('div', {
      className: 'obw-drawer obw-drawer-right',
    },
      React.createElement(Resizer, { side: 'right', current: snap.rightWidth, onChange: setRightWidth }),
      React.createElement(RightCollapseHandle),
      React.createElement(DocumentWorkspace),
    ),
    // Focus / narrow note mode：文档占据左侧 inset 之后的全部主内容轨道。
    snap.rightOpen && (snap.focused || layout.mobileDocument) && React.createElement('div', {
      className: 'obw-drawer obw-drawer-right obw-drawer-focus',
    },
      React.createElement(RightCollapseHandle),
      React.createElement(DocumentWorkspace),
    ),
    !snap.leftOpen && React.createElement('button', {
      className: 'obw-toggle obw-toggle-left',
      title: '打开 Obsidian 笔记导航',
      onClick: () => toggleLeft(true),
    }, '笔记'),
    !snap.rightOpen && React.createElement('button', {
      className: 'obw-toggle obw-toggle-right',
      title: '打开笔记文档工作区',
      onClick: () => toggleRight(true),
    }, '文档'),
    layout.narrow && snap.rightOpen && React.createElement('button', {
      className: 'obw-toggle obw-toggle-right obw-toggle-conversation',
      title: '返回对话',
      onClick: () => toggleRight(false),
    }, '对话'),
    React.createElement(HudSurface),
  )
}
