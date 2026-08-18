/**
 * OutlinePanel：文档目录（辅助栏 Tab）。
 * - 标题层级缩进；当前标题高亮；点击定位；滚动联动；长目录可滚动；可折叠。
 */
import React, { useState, useEffect, useMemo } from 'react'
import { IconChevronDown, IconChevronRight, IconList } from './Icons.js'
import type { NoteDocument } from './useNoteDocument.js'

interface Node {
  level: number
  text: string
  anchor: string
  parents: number[]
}

function buildTree(outline: Array<{ level: number; text: string; anchor: string }>): Node[][] {
  // 按标题顺序构建“根号分组”：每个 ODT 树 = 直至同级标题
  const groups: Node[][] = []
  let cur: Node[] | null = null
  for (const h of outline) {
    if (!cur) {
      cur = [{ level: h.level, text: h.text, anchor: h.anchor, parents: [] }]
      groups.push(cur)
      continue
    }
    if (h.level <= cur[0].level) {
      cur = [{ level: h.level, text: h.text, anchor: h.anchor, parents: [] }]
      groups.push(cur)
    } else {
      cur.push({ level: h.level, text: h.text, anchor: h.anchor, parents: [cur[0].level] })
    }
  }
  return groups
}

export function OutlinePanel(props: { doc: NoteDocument; scroller: HTMLElement | null }): React.ReactElement {
  const { doc, scroller } = props
  const outline = doc.raw?.outline ?? []
  const [active, setActive] = useState('')
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())

  const groups = useMemo(() => buildTree(outline as Array<{ level: number; text: string; anchor: string }>), [doc.raw?.outline])

  // 滚动联动：视口顶部标题高亮
  useEffect(() => {
    if (!scroller || outline.length === 0) return
    const onScroll = (): void => {
      const headings = scroller.querySelectorAll('[data-anchor]')
      let current = ''
      const top = scroller.scrollTop + 100
      for (const h of headings) {
        const a = (h as HTMLElement).getAttribute('data-anchor') ?? ''
        if ((h as HTMLElement).offsetTop <= top) current = a
        else break
      }
      if (current !== active) setActive(current)
    }
    onScroll()
    scroller.addEventListener('scroll', onScroll, { passive: true })
    return () => scroller.removeEventListener('scroll', onScroll)
  }, [scroller, outline.length, active])

  if (outline.length === 0) {
    return React.createElement('div', { className: 'obw-aside-empty' },
      React.createElement('span', { className: 'obw-aside-empty-icon' }, React.createElement(IconList, {})),
      React.createElement('span', {}, '本篇笔记没有标题，暂无目录。'),
    )
  }

  const toggleCollapse = (anchor: string): void => {
    const next = new Set(collapsed)
    if (next.has(anchor)) next.delete(anchor)
    else next.add(anchor)
    setCollapsed(next)
  }

  // 渲染：组内前导节点为 H1，其余缩进
  return React.createElement('div', { className: 'obw-outline' },
    groups.map((g, gi) => {
      const isCollapsed = collapsed.has(g[0].anchor)
      const children = g.slice(1)
      return React.createElement('div', { key: gi, className: 'obw-outline-group' },
        React.createElement('div', {
          className: 'obw-outline-row' + (active === g[0].anchor ? ' obw-outline-row-active' : ''),
          style: { paddingLeft: 4 },
          role: 'button',
          tabIndex: 0,
          title: g[0].text,
          onClick: () => { jump(scroller, g[0].anchor); setActive(g[0].anchor) },
          onKeyDown: (e) => { if (e.key === 'Enter') { jump(scroller, g[0].anchor); setActive(g[0].anchor) } },
        },
          children.length > 0
            ? React.createElement('span', { className: 'obw-outline-chev', onClick: (e) => { e.stopPropagation(); toggleCollapse(g[0].anchor) } }, isCollapsed ? React.createElement(IconChevronRight, { size: 12 }) : React.createElement(IconChevronDown, { size: 12 }))
            : React.createElement('span', { className: 'obw-outline-chev obw-outline-chev-none' }),
          React.createElement('span', { className: 'obw-outline-text' }, g[0].text),
        ),
        !isCollapsed && children.map((n, i) => React.createElement('div', {
          key: i,
          className: 'obw-outline-row obw-outline-child' + (active === n.anchor ? ' obw-outline-row-active' : ''),
          style: { paddingLeft: 6 + (n.level - g[0].level) * 14 },
          role: 'button',
          tabIndex: 0,
          title: n.text,
          onClick: () => { jump(scroller, n.anchor); setActive(n.anchor) },
          onKeyDown: (e) => { if (e.key === 'Enter') { jump(scroller, n.anchor); setActive(n.anchor) } },
        },
          React.createElement('span', { className: 'obw-outline-dot' }),
          React.createElement('span', { className: 'obw-outline-text' }, n.text),
        )),
      )
    }),
  )
}

function jump(scroller: HTMLElement | null, anchor: string): void {
  const el = scroller?.querySelector('[data-anchor="' + CSS.escape(anchor) + '"]')
  el?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}
