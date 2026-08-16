/**
 * Reader：右侧 Markdown 阅读器（root scope）。
 * 数据经 HTTP 读取；渲染用安全元素树；支持 TOC/选中提问/加入上下文/在 Obsidian 打开/复制定位/前进后退。
 */
import React, { useEffect, useRef, useState } from 'react'
import { useSyncExternalStore } from 'react'
import { apiGet, noteUrl, fetchAttachment, enc } from '../api.js'
import { getSnapshot, subscribe, toggleRight, readerBack, readerForward, setSelectionText, setPendingAsk, setPendingContextAdd, openNoteInReader, compareWithPrevious } from '../store.js'
import { renderMarkdownLines } from '../../shared/mdrender.js'
import type { MdNode } from '../../shared/mdrender.js'

interface NoteData {
  vaultId: string
  vaultName: string
  relPath: string
  title: string
  text: string
  outline: { level: number; text: string; anchor: string; line: number }[]
  citation: string
  truncated: boolean
  totalLines: number
  startLine: number
  endLine: number
  totalChars: number
}

function treeToReact(nodes: MdNode[], opts: { onWikilink(target: string): void; onImage(src: string): void; headingRefs: Map<number, HTMLElement> }): React.ReactNode[] {
  let headingIndex = 0
  const map = (list: MdNode[]): React.ReactNode[] => list.map((node, i) => {
    if (node.t === 'text') return node.v
    const attrs: Record<string, unknown> = { ...node.attrs }
    // 槽位桥接对原生 <hr> 不兼容（React #137 无限渲染：搜索命中只切出 '---' 行时触发）。
    // 一律映射为 div，保持观感与语义不变。
    if (node.tag === 'hr') {
      return React.createElement('div', { key: i, className: 'obw-hr' })
    }
    if (node.tag === 'a' && attrs['data-wikilink']) {
      const target = String(attrs['data-wikilink'])
      attrs.onClick = (e: { preventDefault(): void }) => {
        e.preventDefault()
        opts.onWikilink(target)
      }
      delete attrs['data-wikilink']
    } else if (node.tag === 'a' && attrs['data-href']) {
      const href = String(attrs['data-href'])
      attrs.onClick = (e: { preventDefault(): void }) => {
        e.preventDefault()
        if (/^https?:\/\//i.test(href)) window.open(href, '_blank', 'noopener')
        else opts.onWikilink(href)
      }
      delete attrs['data-href']
    } else if (node.tag === 'img' && attrs['data-src']) {
      const src = String(attrs['data-src'])
      delete attrs['data-src']
      attrs.onClick = () => opts.onImage(src)
      attrs.title = '点击加载图片：' + src
      attrs.style = { cursor: 'pointer', color: 'var(--dsw-alias-brand-primary, #79a9ff)', fontSize: 12 }
      return React.createElement('span', { key: i, ...attrs }, '🖼 ' + (String(node.attrs.alt || '图片') || '附件'))
    }
    if (/^h[1-6]$/.test(node.tag)) {
      const idx = headingIndex++
      attrs.id = 'obw-h-' + idx
      attrs.ref = (dom: HTMLElement | null) => {
        if (dom) opts.headingRefs.set(idx, dom)
      }
    }
    return React.createElement(node.tag, { key: i, ...attrs }, map(node.children))
  })
  return map(nodes)
}

function openInObsidian(vaultName: string, relPath: string): void {
  const uri = 'obsidian://open?vault=' + encodeURIComponent(vaultName) + '&file=' + encodeURIComponent(relPath)
  window.location.href = uri
}

export function Reader(): React.ReactElement {
  const snap = useSyncExternalStore(subscribe, getSnapshot)
  const openNote = snap.openNote
  const [data, setData] = useState<NoteData | null>(null)
  const [err, setErr] = useState('')
  const [loading, setLoading] = useState(false)
  const [images, setImages] = useState<Record<string, string>>({})
  const [backlinks, setBacklinks] = useState<{ path: string; display: string; heading?: string; line: number; kind: string; citation: string }[]>([])
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const headingRefs = useRef(new Map<number, HTMLElement>())
  const [toast, setToast] = useState('')

  const showToast = (text: string): void => {
    setToast(text)
    window.setTimeout(() => setToast(''), 2600)
  }

  useEffect(() => {
    if (!openNote) return
    setLoading(true)
    setErr('')
    setBacklinks([])
    void apiGet('/obsidian-workbench/backlinks' + enc({ vault: openNote.vaultId, path: openNote.relPath })).then((d) => {
      if (d && d.ok) setBacklinks(Array.isArray(d.links) ? d.links : [])
    }).catch(() => {})
    apiGet(noteUrl(openNote.vaultId, openNote.relPath, {
      heading: openNote.heading ?? '',
      startLine: openNote.startLine ? String(openNote.startLine) : '',
      endLine: openNote.endLine ? String(openNote.endLine) : '',
    })).then((d) => {
      setLoading(false)
      if (d && d.ok) {
        setData({ ...d, vaultId: openNote.vaultId, vaultName: openNote.vaultName } as NoteData)
      } else {
        setErr((d && d.message) || '读取失败')
      }
    }).catch((e) => {
      setLoading(false)
      setErr(String((e as Error)?.message ?? e))
    })
  }, [openNote?.vaultId, openNote?.relPath, openNote?.heading, openNote?.startLine, openNote?.endLine])

  const headingFromSelection = (): string | undefined => {
    if (!data) return undefined
    let current: string | undefined
    let currentLine = 0
    const lines = data.text.split('\n')
    let count = 0
    for (const line of lines) {
      count += 1
      const m = line.match(/^(#{1,6})\s+(.*)$/)
      if (m && count <= Math.max(1, Math.round(lines.length / 2))) {
        current = m[2].trim()
        currentLine = count
      }
      if (count > Math.round(lines.length / 2)) break
    }
    void currentLine
    return current
  }

  const onSelectText = (): void => {
    const selection = window.getSelection()
    const selected = selection ? selection.toString().trim() : ''
    if (!selected || !data) {
      if (!selected) showToast('未选中文本：先选中一段文字。')
      return
    }
    // 估算选中文本所在行
    const lines = data.text.split('\n')
    const idx = data.text.indexOf(selected.slice(0, 40))
    let line = 1
    if (idx >= 0) {
      const before = data.text.slice(0, idx)
      line = before.split('\n').length
    }
    setSelectionText(selected)
    // 选中文本作为 selection 条目加入上下文（chips 可见、注入带引用与行号）
    setPendingContextAdd({
      items: [{ path: data.relPath, selectionText: selected, startLine: line }],
      label: data.relPath + '（选中文本）',
    })
    setPendingAsk({
      question: '请分析我在笔记「' + data.title + '」中选中的这段文字（选中文本已加入上下文，见上方 chips，来源 ' + data.relPath + ' 第 ' + line + ' 行附近）并回答我的问题：',
      withSelection: true,
    })
    showToast('已准备“询问选中文本”：选中文本已加入上下文，请在输入框补充问题后发送。')
  }

  const addFullNote = (): void => {
    if (!data) return
    setPendingContextAdd({
      items: [{ path: data.relPath }],
      label: data.relPath,
    })
    showToast('已请求把整篇笔记加入上下文（将在下一条消息前注入）。')
  }

  const askNote = (): void => {
    if (!data) return
    setPendingAsk({ question: '请分析当前笔记「' + data.title + '」（' + data.relPath + '）的内容并回答我的问题：', withSelection: false })
    showToast('已准备“询问当前笔记”，请在输入框补充问题后发送。')
  }

  const askHeading = (heading?: string): void => {
    if (!data) return
    setPendingAsk({ question: '请分析当前笔记「' + data.title + '」中标题「' + (heading || '当前标题') + '」下的内容并回答我的问题：', withSelection: false })
    showToast('已准备“询问标题”，请在输入框补充问题后发送。')
  }

  const copyLocator = (): void => {
    if (!data) return
    const text = data.citation
    void navigator.clipboard.writeText(text).then(() => showToast('已复制来源定位：' + text)).catch(() => showToast('复制失败：' + text))
  }

  const wikilinkClick = (target: string): void => {
    if (!data) return
    const clean = target.split('#')[0].trim()
    let candidate = clean
    if (!/\.md$/i.test(candidate)) candidate = candidate + '.md'
    // 先按相对路径（当前笔记目录）再按根路径尝试
    const base = data.relPath.includes('/') ? data.relPath.slice(0, data.relPath.lastIndexOf('/') + 1) : ''
    const tryPaths = [base + candidate, candidate]
    const attempt = (paths: string[]): void => {
      if (!paths.length) {
        showToast('未找到内部链接目标：' + target)
        return
      }
      const path = paths[0]
      apiGet(noteUrl(data.vaultId, path)).then((d) => {
        if (d && d.ok) {
          const heading = target.includes('#') ? target.split('#')[1] : undefined
          openNoteInReader({ vaultId: data.vaultId, vaultName: data.vaultName, relPath: d.relPath, heading })
        } else {
          attempt(paths.slice(1))
        }
      }).catch(() => attempt(paths.slice(1)))
    }
    attempt(tryPaths)
  }

  const imageClick = (src: string): void => {
    if (!data) return
    if (images[src]) {
      showToast('图片已加载')
      return
    }
    const base = data.relPath.includes('/') ? data.relPath.slice(0, data.relPath.lastIndexOf('/') + 1) : ''
    void fetchAttachment(data.vaultId, base + src).then((url) => {
      if (url) {
        setImages((prev) => ({ ...prev, [src]: url }))
      } else {
        showToast('图片加载失败或不受支持：' + src)
      }
    })
  }

  if (!snap.rightOpen) return React.createElement('div')
  if (!openNote) {
    return React.createElement('div', { className: 'obw-reader' },
      React.createElement('div', { className: 'obw-head' },
        React.createElement('span', { className: 'obw-title' }, '笔记阅读器'),
        React.createElement('button', { className: 'obw-btn', onClick: () => toggleRight(false) }, '×'),
      ),
      React.createElement('div', { className: 'obw-scroll obw-muted' }, '在左侧导航中点击一篇笔记即可在此阅读。对话区不受影响。'),
    )
  }

  return React.createElement('div', { className: 'obw-reader' },
    React.createElement('div', { className: 'obw-head' },
      React.createElement('button', { className: 'obw-btn', title: '上一个笔记', disabled: snap.readerIndex <= 0, onClick: readerBack }, '←'),
      React.createElement('button', { className: 'obw-btn', title: '下一个笔记', disabled: snap.readerIndex >= snap.readerStack.length - 1, onClick: readerForward }, '→'),
      React.createElement('span', { className: 'obw-title' }, data ? data.title : openNote.relPath),
      React.createElement('button', { className: 'obw-btn', onClick: () => toggleRight(false) }, '×'),
    ),
    React.createElement('div', { className: 'obw-pathbar' },
      (data ? data.vaultName + '/' + data.relPath : openNote.vaultName + '/' + openNote.relPath) +
      (data ? ' · ' + data.totalLines + ' 行 · ' + data.totalChars + ' 字符' + (data.truncated ? ' · 已截断' : '') : ''),
    ),
    data && data.outline.length > 0 && React.createElement('div', { className: 'obw-toc' },
      data.outline.map((h, i) => React.createElement('span', {
        key: i,
        className: 'obw-toc-item',
        style: { marginLeft: (h.level - 1) * 8 },
        onClick: () => {
          headingRefs.current.get(i)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
        },
      }, h.text)),
    ),
    React.createElement('div', { className: 'obw-actions' },
      React.createElement('button', { className: 'obw-btn', onClick: addFullNote, disabled: !data }, '加入上下文'),
      React.createElement('button', { className: 'obw-btn', onClick: askNote, disabled: !data }, '询问当前笔记'),
      React.createElement('button', { className: 'obw-btn', onClick: () => askHeading(headingFromSelection()), disabled: !data }, '询问当前标题'),
      React.createElement('button', { className: 'obw-btn', onClick: onSelectText, disabled: !data }, '询问选中文本'),
      React.createElement('button', {
        className: 'obw-btn',
        disabled: !data || snap.readerIndex <= 0,
        title: snap.readerIndex <= 0 ? '先在阅读器中打开至少两篇笔记' : '与上一篇打开的笔记比较（两篇全文加入上下文并生成比较提问）',
        onClick: () => {
          const res = compareWithPrevious()
          if (!res.ok) showToast(res.message ?? '无法比较')
        },
      }, '比较两篇'),
      React.createElement('button', { className: 'obw-btn', onClick: copyLocator, disabled: !data }, '复制定位'),
      React.createElement('button', {
        className: 'obw-btn',
        disabled: !data,
        onClick: () => data && openInObsidian(data.vaultName, data.relPath),
      }, '在 Obsidian 打开'),
    ),
    React.createElement('div', {
      className: 'obw-scroll',
      ref: scrollRef,
      onMouseUp: () => {
        const selection = window.getSelection()
        const selected = selection ? selection.toString().trim() : ''
        setSelectionText(selected)
      },
    },
      loading && React.createElement('div', { className: 'obw-muted' }, '读取中…'),
      err && React.createElement('div', { className: 'obw-warn' }, err),
      data && React.createElement('div', { className: 'obw-md' },
        ...treeToReact(renderMarkdownLines(data.text.split('\n')), {
          onWikilink: wikilinkClick,
          onImage: imageClick,
          headingRefs: headingRefs.current,
        }),
        Object.keys(images).length > 0 && React.createElement('div', { style: { marginTop: 10 } },
          Object.entries(images).map(([src, url]) => React.createElement('img', {
            key: src,
            src: url,
            alt: src,
            style: { maxWidth: '100%', borderRadius: 8, marginBottom: 8, display: 'block' },
          })),
        ),
        backlinks.length > 0 && React.createElement('div', { className: 'obw-backlinks' },
          React.createElement('div', { className: 'obw-backlinks-title' }, '反链（' + backlinks.length + '）'),
          backlinks.map((l, i) => React.createElement('div', {
            key: l.path + ':' + l.line + ':' + i,
            className: 'obw-backlink-row',
            title: l.citation,
            onClick: () => data && openNoteInReader({
              vaultId: data.vaultId,
              vaultName: data.vaultName,
              relPath: l.path,
              startLine: l.line,
            }),
          },
            React.createElement('span', { className: 'obw-backlink-path' }, l.path + (l.heading ? ' # ' + l.heading : '') + ' · L' + l.line),
            React.createElement('span', { className: 'obw-backlink-display' }, l.display || l.kind),
          )),
        ),
      ),
    ),
    toast && React.createElement('div', {
      style: {
        position: 'fixed', bottom: 90, right: 20, zIndex: 1600, maxWidth: 420,
        background: 'rgba(30,34,46,.94)', color: '#f4f4f5', border: '1px solid rgba(255,255,255,.22)',
        borderRadius: 10, padding: '8px 14px', fontSize: 12,
      },
    }, toast),
  )
}
