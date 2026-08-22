/** Pure layout calculations for the Workbench dock-inset bridge. */

export type DockLayoutInput = {
  viewportWidth: number
  shellSidebarWidth: number
  leftOpen: boolean
  leftWidth: number
  rightOpen: boolean
  rightWidth: number
  focused: boolean
}

export type DockLayout = {
  narrow: boolean
  medium: boolean
  leftInset: number
  rightInset: number
  docWidth: number
  chatMinWidth: number
  layoutGap: number
  state: 'closed' | 'docked' | 'focus'
  mobileDocument: boolean
  leftPanelVisible: boolean
  leftPanelOverlay: boolean
}

export const BREAKPOINT_NARROW = 1120
export const BREAKPOINT_WIDE = 1440
export const CHAT_MIN_WIDE = 480
export const CHAT_MIN_MEDIUM = 440
export const DOC_MIN_WIDTH = 560
export const DOC_MAX_WIDTH = 760
export const LAYOUT_GAP = 12

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max))
}

function finite(value: number, fallback: number): number {
  return Number.isFinite(value) && value > 0 ? value : fallback
}

/** Solve the actual frame tracks and the panel geometry for one viewport. */
export function resolveDockLayout(input: DockLayoutInput): DockLayout {
  const viewportWidth = finite(input.viewportWidth, BREAKPOINT_WIDE)
  const shellSidebarWidth = Math.max(0, finite(input.shellSidebarWidth, 280))
  const narrow = viewportWidth < BREAKPOINT_NARROW
  const medium = !narrow && viewportWidth < BREAKPOINT_WIDE
  const chatMinWidth = medium ? CHAT_MIN_MEDIUM : CHAT_MIN_WIDE
  // 中等宽度下左导航改为临时覆盖层，不占用对话轨道；仍允许用户主动打开。
  const leftPanelVisible = input.leftOpen
  const leftPanelOverlay = input.leftOpen && medium
  const leftInset = medium
    ? 0
    : Math.max(shellSidebarWidth, leftPanelVisible ? clamp(input.leftWidth, 280, 300) : 0)
  const availableMain = Math.max(0, viewportWidth - leftInset)
  const storedDocWidth = clamp(finite(input.rightWidth, DOC_MIN_WIDTH), DOC_MIN_WIDTH, DOC_MAX_WIDTH)
  const normalDocWidth = input.rightOpen
    ? Math.min(storedDocWidth, Math.max(DOC_MIN_WIDTH, availableMain - chatMinWidth - LAYOUT_GAP))
    : 0
  const mobileDocument = narrow && input.rightOpen
  const focused = input.focused || mobileDocument
  const docWidth = focused ? availableMain : normalDocWidth
  const rightInset = focused ? docWidth : normalDocWidth > 0 ? normalDocWidth + LAYOUT_GAP : 0
  const state = !input.rightOpen ? 'closed' : focused ? 'focus' : 'docked'

  return {
    narrow,
    medium,
    leftInset,
    rightInset,
    docWidth,
    chatMinWidth,
    layoutGap: LAYOUT_GAP,
    state,
    mobileDocument,
    leftPanelVisible,
    leftPanelOverlay,
  }
}

/** Return the area of two rectangles that is shared by both. */
export function intersectionArea(a: Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom'>, b: Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom'>): number {
  const width = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left))
  const height = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top))
  return width * height
}
