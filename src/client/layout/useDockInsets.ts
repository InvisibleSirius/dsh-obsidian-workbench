/** React binding for the Workbench AppFrame dock-inset bridge. */

import { useLayoutEffect, useMemo, useState } from 'react'
import type { WorkbenchSnapshot } from '../store.js'
import { resolveDockLayout } from './layoutGeometry.js'
import { findLayoutFrame, installLayoutBridge, readShellSidebarWidth } from './WorkbenchLayoutBridge.js'

/** Keep the AppFrame tracks and the plugin panels on one geometry source. */
export function useDockInsets(snap: WorkbenchSnapshot) {
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth)
  const [shellSidebarWidth, setShellSidebarWidth] = useState(280)
  const layout = useMemo(() => resolveDockLayout({
    viewportWidth,
    shellSidebarWidth,
    leftOpen: snap.leftOpen,
    leftWidth: snap.leftWidth,
    rightOpen: snap.rightOpen,
    rightWidth: snap.rightWidth,
    focused: snap.focused,
  }), [snap.focused, snap.leftOpen, snap.leftWidth, snap.rightOpen, snap.rightWidth, shellSidebarWidth, viewportWidth])

  useLayoutEffect(() => {
    const onResize = (): void => setViewportWidth(window.innerWidth)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  useLayoutEffect(() => {
    const frame = findLayoutFrame()
    if (!frame) return
    const refreshShellWidth = (): void => {
      const width = readShellSidebarWidth(frame)
      setShellSidebarWidth(current => Math.abs(current - width) > 1 ? width : current)
    }
    refreshShellWidth()
    const cleanup = installLayoutBridge(frame, layout, snap.layoutDragging)
    const observer = new MutationObserver(refreshShellWidth)
    observer.observe(frame, { attributes: true, attributeFilter: ['style', 'data-sidebar-collapsed', 'data-details-collapsed'] })
    const resizeObserver = new ResizeObserver(refreshShellWidth)
    resizeObserver.observe(frame)
    return () => {
      observer.disconnect()
      resizeObserver.disconnect()
      cleanup()
    }
  }, [layout, snap.layoutDragging])

  return layout
}
