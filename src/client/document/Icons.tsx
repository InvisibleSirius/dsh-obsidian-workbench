/**
 * 轻量 SVG 图标集（Gate 2 顶部文档栏 / 辅助栏 / 左侧导航）。
 * 均为受控 inline SVG，含 aria-hidden 与 focusable=false；无第三方图标库依赖。
 */
import React from 'react'

function Svg(props: { d?: string; size?: number; stroke?: boolean; children?: React.ReactNode }): React.ReactElement {
  const size = props.size ?? 16
  return React.createElement('svg', {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: props.stroke ? 'none' : 'currentColor',
    stroke: props.stroke ? 'currentColor' : 'none',
    strokeWidth: props.stroke ? 1.8 : 0,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': true,
    focusable: 'false',
  }, props.children ?? React.createElement('path', { d: props.d ?? '' }))
}

export const IconBack = (p: { size?: number }) => React.createElement(Svg, { d: 'M15 5l-7 7 7 7', stroke: true, ...p })
export const IconForward = (p: { size?: number }) => React.createElement(Svg, { d: 'M9 5l7 7-7 7', stroke: true, ...p })
export const IconClose = (p: { size?: number }) => React.createElement(Svg, { d: 'M6 6l12 12M18 6L6 18', stroke: true, ...p })
export const IconEye = (p: { size?: number }) => React.createElement(Svg, { d: 'M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6z', stroke: true, ...p })
export const IconEdit = (p: { size?: number }) => React.createElement(Svg, { d: 'M4 20h4l11-11-4-4L4 16v4z', stroke: true, ...p })
export const IconSplit = (p: { size?: number }) => React.createElement(Svg, { children: React.createElement(React.Fragment, null,
  React.createElement('rect', { x: 3, y: 4, width: 18, height: 16, rx: 2, stroke: 'currentColor', fill: 'none', strokeWidth: 1.6 }),
  React.createElement('line', { x1: 12, y1: 4, x2: 12, y2: 20, stroke: 'currentColor', strokeWidth: 1.6 }),
) as unknown as React.ReactNode, ...p })
export const IconList = (p: { size?: number }) => React.createElement(Svg, { children: React.createElement(React.Fragment, null,
  React.createElement('line', { x1: 9, y1: 6, x2: 20, y2: 6, stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' }),
  React.createElement('line', { x1: 9, y1: 12, x2: 20, y2: 12, stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' }),
  React.createElement('line', { x1: 9, y1: 18, x2: 20, y2: 18, stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' }),
  React.createElement('circle', { cx: 4.5, cy: 6, r: 1.3, stroke: 'currentColor', strokeWidth: 1.6 }),
  React.createElement('circle', { cx: 4.5, cy: 12, r: 1.3, stroke: 'currentColor', strokeWidth: 1.6 }),
  React.createElement('circle', { cx: 4.5, cy: 18, r: 1.3, stroke: 'currentColor', strokeWidth: 1.6 }),
) as unknown as React.ReactNode, ...p })
export const IconFocus = (p: { size?: number }) => React.createElement(Svg, { d: 'M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3', stroke: true, ...p })
export const IconUnfocus = (p: { size?: number }) => React.createElement(Svg, { d: 'M3 8V5a2 2 0 0 1 2-2h3M16 3h3a2 2 0 0 1 2 2v3M21 16v3a2 2 0 0 1-2 2h-3M8 21H5a2 2 0 0 1-2-2v-3', stroke: true, ...p })
export const IconExternal = (p: { size?: number }) => React.createElement(Svg, { d: 'M14 3h7v7M10 14L21 3M21 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5', stroke: true, ...p })
export const IconMore = (p: { size?: number }) => React.createElement(Svg, { children: React.createElement(React.Fragment, null,
  React.createElement('circle', { cx: 5, cy: 12, r: 1.6, fill: 'currentColor' }),
  React.createElement('circle', { cx: 12, cy: 12, r: 1.6, fill: 'currentColor' }),
  React.createElement('circle', { cx: 19, cy: 12, r: 1.6, fill: 'currentColor' }),
) as unknown as React.ReactNode, ...p })
export const IconFile = (p: { size?: number }) => React.createElement(Svg, { d: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5zM14 3v5h5', stroke: true, ...p })
export const IconFolder = (p: { size?: number }) => React.createElement(Svg, { d: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z', stroke: true, ...p })
export const IconFolderOpen = (p: { size?: number }) => React.createElement(Svg, { d: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v1H4l-1 9V7zM12 12h9v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-1', stroke: true, ...p })
export const IconSearch = (p: { size?: number }) => React.createElement(Svg, { d: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM21 21l-4.35-4.35', stroke: true, ...p })
export const IconTag = (p: { size?: number }) => React.createElement(Svg, { d: 'M4 4h7l9 9-7 7-9-9V4zM8 8h.01', stroke: true, ...p })
export const IconClock = (p: { size?: number }) => React.createElement(Svg, { d: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zm0 4v5l3 2', stroke: true, ...p })
export const IconSave = (p: { size?: number }) => React.createElement(Svg, { d: 'M4 4h13l3 3v13H4V4zm0 4h12v4H4V8zm4 8h8v6H8v-6z', stroke: true, ...p })
export const IconUndo = (p: { size?: number }) => React.createElement(Svg, { d: 'M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3', stroke: true, ...p })
export const IconRedo = (p: { size?: number }) => React.createElement(Svg, { d: 'M15 14l5-5-5-5m5 5H10a6 6 0 0 0 0 12h3', stroke: true, ...p })
export const IconRefresh = (p: { size?: number }) => React.createElement(Svg, { d: 'M4 12a8 8 0 0 1 14-5.5M20 12a8 8 0 0 1-14 5.5M14 6h4V2M10 18H6v4', stroke: true, ...p })
export const IconBot = (p: { size?: number }) => React.createElement(Svg, { d: 'M12 3v2M7 8h10a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2zm-1 6h.01M14 14h.01', stroke: true, ...p })
export const IconCopy = (p: { size?: number }) => React.createElement(Svg, { d: 'M8 8h12v12H8zM8 8l1-4h12l1 4M4 16V4h12', stroke: true, ...p })
export const IconLink = (p: { size?: number }) => React.createElement(Svg, { d: 'M10 14a5 5 0 0 0 7.07 0l2.12-2.12a5 5 0 0 0-7.07-7.07L11 6M14 10a5 5 0 0 0-7.07 0L4.81 12.12a5 5 0 0 0 7.07 7.07L13 18', stroke: true, ...p })
export const IconChevronDown = (p: { size?: number }) => React.createElement(Svg, { d: 'M6 9l6 6 6-6', stroke: true, ...p })
export const IconChevronRight = (p: { size?: number }) => React.createElement(Svg, { d: 'M9 6l6 6-6 6', stroke: true, ...p })
export const IconProperties = (p: { size?: number }) => React.createElement(Svg, { d: 'M4 7h16M4 12h16M4 17h16', stroke: true, ...p })
export const IconPlus = (p: { size?: number }) => React.createElement(Svg, { d: 'M12 5v14M5 12h14', stroke: true, ...p })
