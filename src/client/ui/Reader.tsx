/**
 * Reader/Editor 双模式（Phase 2）。
 * 阅读模式：安全 mdrender 元素树 + TOC + 反链 + wikilink 跳转 + 在 Obsidian 打开。
 * 编辑模式：受控 textarea（原生撤销/重做）、未保存状态、EOL 保留、
 * 外部修改检测（file-state 轮询 4s）、hash 冲突保存保护（拒绝覆盖 + 明示覆盖）。
 * 手动保存 = 显式用户行为（Host 侧免审批，但仍受 writeMode/allowWrite 门）。
 */
import React, { useEffect, useRef, useState } from 'react'
import { useSyncExternalStore } from 'react'
import { apiGet, noteRawUrl, fileStateUrl, saveNote, fetchAttachment, enc } from '../api.js'
import type { NoteRawData } from '../api.js'
import { getSnapshot, subscribe, toggleRight, readerBack, readerForward, setSelectionText, setPendingAsk, setPendingContextAdd, openNoteInReader, compareWithPrevious } from '../store.js'
import { renderMarkdownLines } from '../../shared/mdrender.js'
import type { MdNode } from '../../shared/mdrender.js'

interface BacklinkView {
  path: string
  display: string
  heading?: string
  line: number
  kind: string
  citation: string
}

function normalizeDraft(content: string): string {
  return content.replace(/\r\n/g, '\n')
}

function restoreEol(normalized: string, eol: 'crlf' | 'lf'): string {
  return eol === 'crlf' ? normalized.split('\n').join('\r\n') : normalized
}

function treeToReact(nodes: MdNode[], opts: { onWikilink(target: string): void; onImage(src: string): void; headingRefs: Map<number, HTMLElement> }): React.ReactNode[] {
  let headingIndex = 0
  const map = (list: MdNode[]): React.ReactNode[] => list.map((node, i) => {
    if (node.t === 'text') return node.v
    const attrs: Record<string, unknown> = { ...node.attrs }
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
  const [mode, setMode] = useState<'view' | 'edit'>('view')
  const [raw, setRaw] = useState<NoteRawData | null>(null)
  const [draft, setDraft] = useState('')
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [conflict, setConflict] = useState<{ currentHash: string; currentContent: string } | null>(null)
  const [external, setExternal] = useState(false)
  const [err, setErr] = useState('')
  const [loading, setLoading] = useState(false)
  const [images, setImages] = useState<Record<string, string>>({})
  const [backlinks, setBacklinks] = useState<BacklinkView[]>([])
  const [toast, setToast] = useState('')
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const headingRefs = useRef(new Map<number, HTMLElement>())
  const editorRef = useRef<HTMLTextAreaElement | null>(null)

  const showToast = (text: string): void => {
    setToast(text)
    window.setTimeout(() => setToast(''), 3000)
  }

  const vault = (snap.state?.vaults ?? []).find((v) => v.id === openNote?.vaultId)
  const canEdit = !!openNote && !!raw && (snap.state?.writeMode ?? 'off') === 'ask' && vault?.allowWrite === true && /\.md$/i.test(openNote.relPath)

  useEffect(() => {
    if (!openNote) return
    setLoading(true)
    setErr('')
    setMode('view')
    setDirty(false)
    setConflict(null)
    setExternal(false)
    setDraft('')
    setRaw(null)
    setBacklinks([])
    headingRefs.current = new Map()
    void apiGet(noteRawUrl(openNote.vaultId, openNote.relPath)).then((d) => {
      setLoading(false)
      if (d && d.ok) {
        setRaw(d as NoteRawData)
        setDraft(normalizeDraft((d as NoteRawData).content))
      } else {
        setErr((d && d.message) || '读取失败')
      }
    }).catch((e) => {
      setLoading(false)
      setErr(String((e as Error)?.message ?? e))
    })
    void apiGet('/obsidian-workbench/backlinks' + enc({ vault: openNote.vaultId, path: openNote.relPath })).then((d) => {
      if (d && d.ok) setBacklinks(Array.isArray(d.links) ? d.links : [])
    }).catch(() => {})
  }, [openNote?.vaultId, openNote?.relPath])

  useEffect(() => {
    if (!openNote?.heading || !raw) return
    const idx = raw.outline.findIndex((h) => h.anchor === openNote.heading || h.text === openNote.heading)
    if (idx < 0) return
    const timer = window.setTimeout(() => {
      headingRefs.current.get(idx)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }, 200)
    return () => window.clearTimeout(timer)
  }, [raw, openNote?.heading])

  useEffect(() => {
    if (!raw) return
    const timer = window.setInterval(() => {
      void apiGet(fileStateUrl(raw.vaultId, raw.relPath)).then((d) => {
        if (!d || !d.ok) return
        if (d.contentHash === raw.contentHash) return
        if (mode === 'view') {
          void apiGet(noteRawUrl(raw.vaultId, raw.relPath)).then((fresh) => {
            if (fresh && fresh.ok) {
              setRaw(fresh as NoteRawData)
              setDraft(normalizeDraft((fresh as NoteRawData).content))
            }
          }).catch(() => {})
        } else {
          setExternal(true)
        }
      }).catch(() => {})
    }, 4000)
    return () => window.clearInterval(timer)
  }, [raw?.vaultId, raw?.relPath, raw?.contentHash, mode])

  const reloadFromDisk = (acceptExternal: boolean): void => {
    if (!raw) return
    if (mode === 'edit' && dirty && !acceptExternal) {
      showToast('有未保存修改：请先保存或取消修改。')
      return
    }
    void apiGet(noteRawUrl(raw.vaultId, raw.relPath)).then((d) => {
      if (d && d.ok) {
        setRaw(d as NoteRawData)
        setDraft(normalizeDraft((d as NoteRawData).content))
        setDirty(false)
        setConflict(null)
        setExternal(false)
        showToast('已重新加载磁盘内容。')
      } else {
        showToast('重新加载失败：' + ((d && d.message) || '读取失败'))
      }
    }).catch((e) => showToast(String((e as Error)?.message ?? e)))
  }

  const doSave = (): void => {
    if (!raw || !canEdit) return
    const content = restoreEol(draft, raw.eol)
    setSaving(true)
    void saveNote(raw.vaultId, raw.relPath, content, raw.contentHash).then((res) => {
      setSaving(false)
      if (res.ok) {
        setRaw({ ...raw, content, contentHash: res.contentHash ?? raw.contentHash, mtime: res.mtime ?? raw.mtime, size: res.bytes ?? raw.size })
        setDirty(false)
        setConflict(null)
        setExternal(false)
        showToast('已保存' + (res.backupPath ? '（已生成备份）' : ''))
      } else if (res.code === 'conflict') {
        setConflict({ currentHash: res.currentHash ?? '', currentContent: res.currentContent ?? '' })
        showToast('保存冲突：文件已被外部修改，未覆盖。')
      } else {
        showToast('保存失败：' + (res.message || res.code || '未知错误'))
      }
    }).catch((e) => {
      setSaving(false)
      showToast(String((e as Error)?.message ?? e))
    })
  }

  const forceOverwrite = (): void => {
    if (!raw || !conflict) return
    const content = restoreEol(draft, raw.eol)
    setSaving(true)
    void saveNote(raw.vaultId, raw.relPath, content, conflict.currentHash).then((res) => {
      setSaving(false)
      if (res.ok) {
        setRaw({ ...raw, content, contentHash: res.contentHash ?? raw.contentHash, mtime: res.mtime ?? raw.mtime, size: res.bytes ?? raw.size })
        setDirty(false)
        setConflict(null)
        showToast('已按你的内容覆盖保存。')
      } else {
        showToast('覆盖保存失败：' + (res.message || res.code || '未知错误'))
      }
    }).catch((e) => {
      setSaving(false)
      showToast(String((e as Error)?.message ?? e))
    })
  }

  const headingFromSelection = (): string | undefined => {
    if (!raw) return undefined
    const lines = raw.content.split('\n')
    let current: string | undefined
    let count = 0
    for (const line of lines) {
      count += 1
      const m = line.match(/^(#{1,6})\s+(.*)$/)
      if (m && count <= Math.max(1, Math.round(lines.length / 2))) current = m[2].trim()
      if (count > Math.round(lines.length / 2)) break
    }
    return current
  }

  const onSelectText = (): void => {
    const selection = window.getSelection()
    const selected = selection ? selection.toString().trim() : ''
    if (!selected || !raw) {
      if (!selected) showToast('未选中文本：先选中一段文字。')
      return
    }
    const lines = raw.content.split('\n')
    const idx = raw.content.indexOf(selected.slice(0, 40))
    let line = 1
    if (idx >= 0) {
      const before = raw.content.slice(0, idx)
      line = before.split('\n').length
    }
    setSelectionText(selected)
    setPendingContextAdd({
      items: [{ path: raw.relPath, selectionText: selected, startLine: line }],
      label: raw.relPath + '（选中文本）',
    })
    setPendingAsk({
      question: '请分析我在笔记「' + raw.title + '」中选中的这段文字（选中文本已加入上下文，见上方 chips，来源 ' + raw.relPath + ' 第 ' + line + ' 行附近）并回答我的问题：',
      withSelection: true,
    })
    showToast('已准备“询问选中文本”：选中文本已加入上下文，请在输入框补充问题后发送。')
  }

  const addFullNote = (): void => {
    if (!raw) return
    setPendingContextAdd({ items: [{ path: raw.relPath }], label: raw.relPath })
    showToast('已请求把整篇笔记加入上下文（将在下一条消息前注入）。')
  }

  const askNote = (): void => {
    if (!raw) return
    setPendingAsk({ question: '请分析当前笔记「' + raw.title + '」（' + raw.relPath + '）的内容并回答我的问题：', withSelection: false })
    showToast('已准备“询问当前笔记”，请在输入框补充问题后发送。')
  }

  const askHeading = (heading?: string): void => {
    if (!raw) return
    setPendingAsk({ question: '请分析当前笔记「' + raw.title + '」中标题「' + (heading || '当前标题') + '」下的内容并回答我的问题：', withSelection: false })
    showToast('已准备“询问标题”，请在输入框补充问题后发送。')
  }

  const copyLocator = (): void => {
    if (!raw) return
    void navigator.clipboard.writeText(raw.citation).then(() => showToast('已复制来源定位：' + raw.citation)).catch(() => showToast('复制失败：' + raw.citation))
  }

  const wikilinkClick = (target: string): void => {
    if (!raw) return
    const clean = target.split('#')[0].trim()
    let candidate = clean
    if (!/\.md$/i.test(candidate)) candidate = candidate + '.md'
    const base = raw.relPath.includes('/') ? raw.relPath.slice(0, raw.relPath.lastIndexOf('/') + 1) : ''
    const tryPaths = [base + candidate, candidate]
    const attempt = (paths: string[]): void => {
      if (!paths.length) {
        showToast('未找到内部链接目标：' + target)
        return
      }
      const path = paths[0]
      apiGet(noteRawUrl(raw.vaultId, path)).then((d) => {
        if (d && d.ok) {
          const heading = target.includes('#') ? target.split('#')[1] : undefined
          openNoteInReader({ vaultId: raw.vaultId, vaultName: raw.vaultName, relPath: (d as NoteRawData).relPath, heading })
        } else {
          attempt(paths.slice(1))
        }
      }).catch(() => attempt(paths.slice(1)))
    }
    attempt(tryPaths)
  }

  const imageClick = (src: string): void => {
    if (!raw) return
    if (images[src]) {
      showToast('图片已加载')
      return
    }
    const base = raw.relPath.includes('/') ? raw.relPath.slice(0, raw.relPath.lastIndexOf('/') + 1) : ''
    void fetchAttachment(raw.vaultId, base + src).then((url) => {
      if (url) {
        setImages((prev) => ({ ...prev, [src]: url }))
      } else {
        showToast('图片加载失败或不受支持：' + src)
      }
    })
  }

  const doUndo = (): void => {
    editorRef.current?.focus()
    try { document.execCommand('undo') } catch { /* 浏览器不支持时静默 */ }
  }

  const doRedo = (): void => {
    editorRef.current?.focus()
    try { document.execCommand('redo') } catch { /* 浏览器不支持时静默 */ }
  }

  if (!snap.rightOpen) return React.createElement('div')
  if (!openNote) {
    return React.createElement('div', { className: 'obw-reader' },
      React.createElement('div', { className: 'obw-head' },
        React.createElement('span', { className: 'obw-title' }, '笔记阅读器'),
        React.createElement('button', { className: 'obw-btn', onClick: () => toggleRight(false) }, '×'),
      ),
      React.createElement('div', { className: 'obw-scroll obw-muted' }, '在左侧导航中点击一篇笔记即可在此阅读或编辑。对话区不受影响。'),
    )
  }

  const title = raw ? raw.title : openNote.relPath
  const pathLabel = (raw ? raw.vaultName + '/' + raw.relPath : openNote.vaultName + '/' + openNote.relPath) +
    (raw ? ' · ' + raw.totalLines + ' 行 · ' + raw.size + ' 字符' : '')

  return React.createElement('div', { className: 'obw-reader' },
    React.createElement('div', { className: 'obw-head' },
      React.createElement('button', { className: 'obw-btn', title: '上一个笔记', disabled: snap.readerIndex <= 0, onClick: readerBack }, '←'),
      React.createElement('button', { className: 'obw-btn', title: '下一个笔记', disabled: snap.readerIndex >= snap.readerStack.length - 1, onClick: readerForward }, '→'),
      React.createElement('span', { className: 'obw-title' }, (dirty ? '● ' : '') + title),
      React.createElement('span', { className: 'obw-tab' + (mode === 'view' ? ' obw-tab-active' : ''), style: { cursor: 'pointer' }, onClick: () => setMode('view') }, '阅读'),
      React.createElement('button', {
        className: 'obw-tab',
        disabled: !canEdit,
        title: canEdit ? '编辑 Markdown 源码' : '只读模式：需在设置中开启写入并授权该 Vault（AI 辅助编辑模式）',
        onClick: () => setMode('edit'),
      }, '编辑'),
      React.createElement('button', { className: 'obw-btn', onClick: () => toggleRight(false) }, '×'),
    ),
    React.createElement('div', { className: 'obw-pathbar' }, pathLabel),
    mode === 'edit' && React.createElement('div', { className: 'obw-editor-toolbar' },
      React.createElement('button', { className: 'obw-btn', disabled: saving || !dirty, onClick: doSave }, saving ? '保存中…' : '保存'),
      React.createElement('button', { className: 'obw-btn', disabled: !dirty, title: '放弃未保存修改，恢复磁盘内容', onClick: () => reloadFromDisk(true) }, '取消修改'),
      React.createElement('button', { className: 'obw-btn', title: '撤销（原生编辑历史）', onClick: doUndo }, '撤销'),
      React.createElement('button', { className: 'obw-btn', title: '重做（原生编辑历史）', onClick: doRedo }, '重做'),
      dirty && React.createElement('span', { className: 'obw-dirty-tag' }, '未保存'),
    ),
    mode === 'edit' && external && React.createElement('div', { className: 'obw-banner-warn' },
      React.createElement('span', {}, '⚠ 文件已在外部（如 Obsidian）被修改。'),
      React.createElement('button', { className: 'obw-btn', onClick: () => reloadFromDisk(true) }, '放弃我的修改并重载'),
      React.createElement('button', { className: 'obw-btn', onClick: () => setExternal(false) }, '忽略'),
    ),
    mode === 'edit' && conflict && React.createElement('div', { className: 'obw-conflict' },
      React.createElement('div', {}, '保存冲突：文件在打开后被外部修改。你可以重载外部版本，或明确覆盖。'),
      React.createElement('div', { className: 'obw-conflict-actions' },
        React.createElement('button', { className: 'obw-btn', onClick: () => reloadFromDisk(true) }, '用外部版本重载'),
        React.createElement('button', { className: 'obw-btn obw-btn-danger', disabled: saving, title: '以编辑器当前内容覆盖外部版本（显式确认）', onClick: forceOverwrite }, '仍以我的内容覆盖'),
        React.createElement('button', { className: 'obw-btn', onClick: () => setConflict(null) }, '取消'),
      ),
      React.createElement('pre', { className: 'obw-conflict-pre' }, conflict.currentContent.slice(0, 4000)),
    ),
    mode === 'edit' && React.createElement('textarea', {
      className: 'obw-editor',
      ref: editorRef,
      value: draft,
      spellCheck: false,
      autoCapitalize: 'off',
      autoCorrect: 'off',
      onChange: (e: { target: { value: string } }) => {
        setDraft(e.target.value)
        setDirty(true)
      },
    }),
    mode === 'view' && raw && raw.outline.length > 0 && React.createElement('div', { className: 'obw-toc' },
      raw.outline.map((h, i) => React.createElement('span', {
        key: i,
        className: 'obw-toc-item',
        style: { marginLeft: (h.level - 1) * 8 },
        onClick: () => {
          headingRefs.current.get(i)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
        },
      }, h.text)),
    ),
    mode === 'view' && React.createElement('div', { className: 'obw-actions' },
      React.createElement('button', { className: 'obw-btn', onClick: addFullNote, disabled: !raw }, '加入上下文'),
      React.createElement('button', { className: 'obw-btn', onClick: askNote, disabled: !raw }, '询问当前笔记'),
      React.createElement('button', { className: 'obw-btn', onClick: () => askHeading(headingFromSelection()), disabled: !raw }, '询问当前标题'),
      React.createElement('button', { className: 'obw-btn', onClick: onSelectText, disabled: !raw }, '询问选中文本'),
      React.createElement('button', {
        className: 'obw-btn',
        disabled: !raw || snap.readerIndex <= 0,
        title: snap.readerIndex <= 0 ? '先在阅读器中打开至少两篇笔记' : '与上一篇打开的笔记比较（两篇全文加入上下文并生成比较提问）',
        onClick: () => {
          const res = compareWithPrevious()
          if (!res.ok) showToast(res.message ?? '无法比较')
        },
      }, '比较两篇'),
      React.createElement('button', { className: 'obw-btn', onClick: copyLocator, disabled: !raw }, '复制定位'),
      React.createElement('button', {
        className: 'obw-btn',
        disabled: !raw,
        onClick: () => raw && openInObsidian(raw.vaultName, raw.relPath),
      }, '在 Obsidian 打开'),
    ),
    mode === 'view' && React.createElement('div', {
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
      raw && React.createElement('div', { className: 'obw-md' },
        ...treeToReact(renderMarkdownLines(raw.content.split('\n')), {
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
            onClick: () => raw && openNoteInReader({
              vaultId: raw.vaultId,
              vaultName: raw.vaultName,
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
