/**
 * Markdown 受控组件集合：把 mdast/hast 元素映射为受控 React 组件。
 * - 全部文本只经 text/children 传递，绝不使用 dangerouslySetInnerHTML。
 * - wikilink:/tag:/embed-image: 内部 scheme → 拦截并回调 handlers（打开笔记 / chip / Vault 附件）。
 * - 外链 http(s)/mailto/data:image → 受信 <a target=_blank rel=noopener>。
 * - code block → 语言标签 + 复制按钮；table → 横向滚动容器；callout / embed → 专属组件。
 * - heading → 附加 data-anchor（与宿 head outline 语义一致）供 Outline 定位。
 * - embed → 递归 MarkdownReader，depth/visited 经 ComponentContext 传递。
 */
import React, { useState, useEffect } from 'react'
import { MarkdownReader, type RenderHandlers } from './renderer.js'
import { slugifyHeading } from './anchors.js'
import { shouldBlockEmbed } from './obsidian-embed.js'

export interface ComponentContext {
  vaultId?: string
  relPath?: string
  enableAnchors: boolean
  depth?: number
  visited?: string[]
  /** embed 递归时提供的环境上下文 */
  rootRelPath?: string
}

/** 供 renderer 引用的占位导出（结构稳定）。 */
export const MarkdownHandlers = null as unknown as RenderHandlersShim
type RenderHandlersShim = RenderHandlers

/** 安全外链判定：http(s)/mailto/data:image 之外一律不放行。 */
function externalHref(href: string): string | null {
  const m = /^([a-z][a-z0-9+.-]*):/i.exec(String(href ?? ''))
  if (!m) return null
  const scheme = m[1].toLowerCase()
  if (scheme === 'http' || scheme === 'https' || scheme === 'mailto') return href
  if (scheme === 'data' && /^data:image\//i.test(href)) return href
  return null
}

function CodeBlock(props: { lang?: string; code?: string; children?: React.ReactNode }): React.ReactElement {
  const [copied, setCopied] = useState(false)
  const text = props.code ?? ''
  const copy = (): void => {
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    }).catch(() => {})
  }
  return React.createElement('div', { className: 'obw-codeblock' },
    React.createElement('div', { className: 'obw-codeblock-head' },
      React.createElement('span', { className: 'obw-codeblock-lang' }, props.lang || 'text'),
      React.createElement('button', { type: 'button', className: 'obw-codeblock-copy', 'aria-label': '复制代码', title: '复制代码', onClick: copy }, copied ? '已复制 ✓' : '复制'),
    ),
    React.createElement('pre', { className: 'obw-codeblock-pre' },
      React.createElement('code', { className: props.lang ? 'language-' + props.lang : undefined }, props.children),
    ),
  )
}

function TaskCheckbox(props: { checked?: boolean; disabled?: boolean }): React.ReactElement {
  return React.createElement('span', { className: 'obw-task-cb' },
    React.createElement('input', { type: 'checkbox', checked: !!props.checked, disabled: true, readOnly: true, 'aria-label': props.checked ? '已完成' : '未完成' }),
  )
}

function LinkComponent(props: {
  href?: string
  children?: React.ReactNode
  handlers: RenderHandlers
}): React.ReactElement {
  const href = props.href ?? ''
  if (href === 'wikilink:#' || href === 'wikilink:') {
    return React.createElement('span', { className: 'obw-link obw-link-self' }, props.children)
  }
  if (href.startsWith('wikilink:')) {
    const body = href.slice('wikilink:'.length)
    const hash = body.indexOf('#')
    const target = hash >= 0 ? body.slice(0, hash) : body
    const sub = hash >= 0 ? body.slice(hash + 1) : ''
    return React.createElement('span', {
      className: 'obw-link obw-link-wikilink',
      role: 'link',
      tabIndex: 0,
      title: '打开笔记：' + (target || '当前笔记'),
      onClick: () => props.handlers?.onWikilink?.(target, sub || undefined),
      onKeyDown: (e: React.KeyboardEvent) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); props.handlers?.onWikilink?.(target, sub || undefined) }
      },
    }, props.children)
  }
  if (href.startsWith('tag:')) {
    const tag = href.slice('tag:'.length)
    return React.createElement('span', { className: 'obw-tag', title: '标签：#' + tag }, '#' + tag)
  }
  const safe = externalHref(href)
  if (!safe) return React.createElement('span', { className: 'obw-link obw-link-blocked', title: '已阻止不安全链接' }, props.children)
  return React.createElement('a', { className: 'obw-link', href: safe, target: '_blank', rel: 'noopener noreferrer' }, props.children)
}

/** 图片组件：embed-image: → Vault 附件接口；http/data → 直连；相对路径 → Vault 附件接口。 */
function ImageComponent(props: {
  src?: string
  alt?: string
  width?: string
  handlers: RenderHandlers
  ctx: ComponentContext
}): React.ReactElement {
  const src = props.src ?? ''
  const [url, setUrl] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    setUrl(null)
    setFailed(false)
    if (src.startsWith('embed-image:')) {
      const target = src.slice('embed-image:'.length)
      if (props.handlers?.resolveImage) {
        props.handlers.resolveImage(target).then((u) => { if (u) setUrl(u); else setFailed(true) }).catch(() => setFailed(true))
      } else setFailed(true)
      return
    }
    if (externalHref(src)) setUrl(src)
    else if (props.handlers?.resolveImage) {
      props.handlers.resolveImage(src).then((u) => { if (u) setUrl(u); else setFailed(true) }).catch(() => setFailed(true))
    } else setFailed(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src])
  const style = ({ maxWidth: '100%', ...(props.width ? { width: props.width } : {}) }) as React.CSSProperties
  if (failed) return React.createElement('span', { className: 'obw-img-fallback' }, '🖼 ' + (props.alt || '图片不可用'))
  if (!url) return React.createElement('span', { className: 'obw-img-loading' }, '图片加载中…')
  return React.createElement('img', { className: 'obw-img', src: url, alt: props.alt ?? '', style })
}

/** heading：附加 data-anchor + DOM id（供 Outline 定位/高亮）。 */
function Heading(props: {
  level: number
  node?: unknown
  children?: React.ReactNode
  ctx: ComponentContext
}): React.ReactElement {
  const text = extractText(props.children)
  const anchor = slugifyHeading(text)
  const tag = 'h' + props.level
  return React.createElement(tag, { className: 'obw-heading obw-heading-' + props.level, 'data-anchor': anchor, id: 'obw-h-' + anchor }, props.children)
}

function CalloutView(props: {
  'data-callout-type'?: string
  'data-callout-title'?: string
  children?: React.ReactNode
}): React.ReactElement {
  const type = (props['data-callout-type'] ?? 'note').toLowerCase()
  const title = props['data-callout-title']
  const icons: Record<string, string> = {
    note: 'ℹ', warning: '⚠', tip: '💡', info: 'ℹ', danger: '⛔',
    important: '❗', success: '✔', question: '❓', fail: '✖', error: '✖',
    caution: '⚠', example: '✎', quote: '❝', abstract: '◫', bug: '✖', check: '✔', todo: '☑',
  }
  return React.createElement('div', { className: 'obw-callout obw-callout-' + type },
    React.createElement('div', { className: 'obw-callout-head' },
      React.createElement('span', { className: 'obw-callout-icon' }, icons[type] ?? 'ℹ'),
      React.createElement('span', { className: 'obw-callout-title' }, title && title.trim() ? title : type.toUpperCase()),
    ),
    React.createElement('div', { className: 'obw-callout-body' }, props.children),
  )
}

/** note embed：解析目标 → 递归 MarkdownReader（深度限制 + 循环检测）。 */
function EmbedView(props: {
  'data-embed-target'?: string
  'data-embed-subpath'?: string
  handlers: RenderHandlers
  ctx: ComponentContext
}): React.ReactElement {
  const target = props['data-embed-target'] ?? ''
  const subpath = props['data-embed-subpath']
  const depth = props.ctx?.depth ?? 0
  const visited = props.ctx?.visited ?? []
  const [content, setContent] = useState<string | undefined>(undefined)
  const [missing, setMissing] = useState(false)
  const [blocked, setBlocked] = useState<'cycle' | 'depth' | 'unresolved' | null>(null)

  useEffect(() => {
    if (!props.handlers?.resolveEmbed) { setBlocked('unresolved'); return }
    const block = shouldBlockEmbed(target, subpath, depth, visited)
    if (block) { setBlocked(block === 'cycle' ? 'cycle' : 'depth'); return }
    let cancelled = false
    props.handlers.resolveEmbed(target, subpath).then((res) => {
      if (cancelled) return
      if (res === null) { setMissing(true); return }
      setContent(res)
    }).catch(() => { if (!cancelled) setMissing(true) })
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, subpath, depth])

  if (blocked === 'cycle') return React.createElement('div', { className: 'obw-embed obw-embed-err' }, '⚠ 循环嵌入已阻断：' + target)
  if (blocked === 'depth') return React.createElement('div', { className: 'obw-embed obw-embed-err' }, '⚠ 嵌入层级过深，已停止展开')
  if (blocked === 'unresolved') return React.createElement('div', { className: 'obw-embed obw-embed-err' }, '⚠ 无法解析嵌入：' + target)
  if (missing) return React.createElement('div', { className: 'obw-embed obw-embed-missing' }, '未找到嵌入目标：' + target)
  if (content === undefined && blocked === null) return React.createElement('div', { className: 'obw-embed obw-embed-loading' }, '嵌入加载中…')

  return React.createElement('div', { className: 'obw-embed' },
    React.createElement('div', { className: 'obw-embed-tag' }, '嵌入 · ' + target + (subpath ? ' # ' + subpath : '')),
    React.createElement(
      MarkdownReader,
      {
        content: content ?? '',
        vaultId: props.ctx?.vaultId,
        relPath: target,
        handlers: props.handlers,
        enableAnchors: false,
        depth: depth + 1,
        visited: [...visited, (target || '') + '#' + (subpath || '')],
      },
    ),
  )
}

function extractText(children: React.ReactNode): string {
  if (children == null) return ''
  if (typeof children === 'string') return children
  if (Array.isArray(children)) return children.map(extractText).join('')
  const c = children as { props?: { children?: React.ReactNode } }
  return c.props ? extractText(c.props.children) : ''
}

/** 组装 react-markdown components 表。 */
export function MarkdownComponents(handlers: RenderHandlers, ctx: ComponentContext): Record<string, unknown> {
  const a = (p: Record<string, unknown>): React.ReactNode => React.createElement(LinkComponent, { ...p, handlers } as any)
  const img = (p: Record<string, unknown>): React.ReactNode => React.createElement(ImageComponent, { ...p, handlers, ctx } as any)
  const pre = (p: { node?: unknown; children?: React.ReactNode }): React.ReactNode => {
    let lang = ''
    const n: any = p.node
    const codeChild: any[] = n?.children ?? []
    const codeNode = codeChild.find((c: any) => c.tagName === 'code')
    const cls: string[] = codeNode?.properties?.className ?? []
    const langCls = cls.find((c: string) => c.startsWith('language-'))
    if (langCls) lang = langCls.slice('language-'.length)
    return React.createElement(CodeBlock, { lang, code: extractText(p.children), children: p.children })
  }
  const heading = (level: number) => (p: Record<string, unknown>): React.ReactNode =>
    React.createElement(Heading, { ...p, level, ctx } as any)

  const passthrough = (type: string) => (p: Record<string, unknown>): React.ReactNode =>
    React.createElement(type, p, p.children as React.ReactNode)

  return {
    h1: heading(1), h2: heading(2), h3: heading(3), h4: heading(4), h5: heading(5), h6: heading(6),
    p: passthrough('p'),
    a,
    img,
    pre,
    code: passthrough('code'),
    blockquote: passthrough('blockquote'),
    ul: passthrough('ul'),
    ol: passthrough('ol'),
    li: passthrough('li'),
    table: (p: Record<string, unknown>) => React.createElement('div', { className: 'obw-table-wrap' }, React.createElement('table', p, p.children as React.ReactNode)) as React.ReactNode,
    thead: passthrough('thead'),
    tbody: passthrough('tbody'),
    tr: passthrough('tr'),
    th: passthrough('th'),
    td: passthrough('td'),
    input: (p: { checked?: boolean }) => React.createElement(TaskCheckbox, { checked: p.checked }) as React.ReactNode,
    hr: () => React.createElement('hr'),
    strong: passthrough('strong'),
    em: passthrough('em'),
    del: passthrough('del'),
    // Obsidian 自定义元素
    'obw-callout': (p: Record<string, unknown>) => React.createElement(CalloutView, p) as React.ReactNode,
    'obw-embed': (p: Record<string, unknown>) => React.createElement(EmbedView, { ...p, handlers, ctx } as any) as React.ReactNode,
    'obw-embed-error': (p: Record<string, unknown>) => React.createElement('div', { className: 'obw-embed obw-embed-err' }, '⚠ 非法嵌入目标：' + String((p as any)['data-embed-target'] ?? '')) as React.ReactNode,
  }
}
