/** DOM bridge between the plugin dock and Harness AppFrame. */

import type { DockLayout } from './layoutGeometry.js'

export const LAYOUT_BRIDGE_ATTRIBUTE = 'data-obw-layout-bridge'

/** Locate the stable AppFrame element that owns the shell overlay slot. */
export function findLayoutFrame(): HTMLElement | null {
  const overlay = document.querySelector<HTMLElement>('[data-shell-overlay]')
  const frame = overlay?.parentElement
  return frame instanceof HTMLElement ? frame : null
}

/** Read the Harness-owned sidebar track before the bridge overrides its grid. */
export function readShellSidebarWidth(frame: HTMLElement): number {
  const firstTrack = frame.style.gridTemplateColumns.match(/^\s*([0-9]+(?:\.[0-9]+)?)px/)
  if (firstTrack) return Number(firstTrack[1])
  const firstChild = frame.firstElementChild
  const width = firstChild instanceof HTMLElement ? firstChild.getBoundingClientRect().width : 0
  return Number.isFinite(width) && width > 0 ? width : 280
}

/** Publish one resolved layout to the AppFrame and return its cleanup function. */
export function installLayoutBridge(frame: HTMLElement, layout: DockLayout, dragging: boolean): () => void {
  frame.setAttribute(LAYOUT_BRIDGE_ATTRIBUTE, '')
  frame.dataset.obwLayoutState = layout.state
  frame.dataset.obwMobileView = layout.mobileDocument ? 'document' : 'conversation'
  if (dragging) frame.dataset.obwLayoutDragging = ''
  else delete frame.dataset.obwLayoutDragging
  frame.style.setProperty('--obw-left-inset', `${layout.leftInset}px`)
  frame.style.setProperty('--obw-right-inset', `${layout.rightInset}px`)
  frame.style.setProperty('--obw-chat-min-width', `${layout.chatMinWidth}px`)
  frame.style.setProperty('--obw-doc-width', `${layout.docWidth}px`)
  frame.style.setProperty('--obw-layout-gap', `${layout.layoutGap}px`)
  frame.style.setProperty('--obw-left-panel-width', `${Math.max(280, layout.leftInset)}px`)

  return () => {
    if (frame.getAttribute(LAYOUT_BRIDGE_ATTRIBUTE) !== null) frame.removeAttribute(LAYOUT_BRIDGE_ATTRIBUTE)
    delete frame.dataset.obwLayoutState
    delete frame.dataset.obwMobileView
    delete frame.dataset.obwLayoutDragging
    for (const name of ['--obw-left-inset', '--obw-right-inset', '--obw-chat-min-width', '--obw-doc-width', '--obw-layout-gap', '--obw-left-panel-width']) {
      frame.style.removeProperty(name)
    }
  }
}
