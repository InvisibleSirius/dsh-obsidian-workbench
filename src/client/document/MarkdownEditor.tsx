/**
 * MarkdownEditor：基于 CodeMirror 6 的 Markdown 编辑器（Gate 3）。
 * - 受控模式：外部 draft 变化时以「无重绘」方式同步（仅当与编辑器当前值不同）。
 * - 语法高亮（lang-markdown）；自动换行；原生撤销/重做；搜索替换；行号可开关；
 * - 选区变更回调（供 AI 选区工具栏使用）；Esc 关闭搜索面板；
 * - 保留原始换行与未编辑内容（CodeMirror 不做格式化）。
 * 通过 ref 向父组件暴露命令（undo/redo/focus/insertText）。
 */
import React, { useEffect, useRef, useImperativeHandle, forwardRef } from 'react'
import { EditorState, Compartment } from '@codemirror/state'
import { EditorView, keymap, lineNumbers, drawSelection, highlightActiveLine, highlightActiveLineGutter } from '@codemirror/view'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { indentWithTab, defaultKeymap, history, historyKeymap, undo, redo } from '@codemirror/commands'
import { searchKeymap, highlightSelectionMatches } from '@codemirror/search'
import { syntaxHighlighting, HighlightStyle, bracketMatching, indentOnInput, foldGutter, foldKeymap } from '@codemirror/language'
import { tags as cmTags } from '@lezer/highlight'

export interface MarkdownEditorHandle {
  undo(): void
  redo(): void
  focus(): void
  insertAtSelection(text: string): void
  getSelection(): { from: number; to: number; text: string }
  scrollToLine(line: number): void
  /** 主选区在视口中的坐标（浮动 AI 工具栏定位用）。 */
  getSelectionRect(): { top: number; left: number; height: number } | null
}

export interface MarkdownEditorProps {
  value: string
  onChange(value: string): void
  onSelectionChange?(start: number, end: number): void
  /** 是否显示行号（分屏源码默认显示，编辑模式默认关闭）。 */
  showLineNumbers?: boolean
  /** 是否自动换行。 */
  wrap?: boolean
  /** 字号（默认 13.5）。 */
  fontSize?: number
  className?: string
  /** 滚动比例回调（0..1；分屏同步用）。 */
  onScroll?: (ratio: number) => void
}

/**
 * 使用 Harness theme tokens 的自定义 CodeMirror 主题（明暗自适应）。
 * 参考 CodeMirror 默认 dark bitmap，用 CSS 变量承载颜色。
 */
const workspaceTheme = EditorView.theme({
  '&': { height: '100%', fontSize: 'var(--obw-editor-font, 13.5px)', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace' },
  '.cm-scroller': { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', lineHeight: '1.7' },
  '.cm-content': { caretColor: 'var(--dsw-alias-label-primary, #f4f4f5)', padding: '10px 0' },
  '&.cm-focused': { outline: 'none' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--dsw-alias-brand-primary, #79a9ff)' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection':
    { backgroundColor: 'color-mix(in srgb, var(--dsw-alias-brand-primary, #79a9ff) 30%, transparent)' },
  '.cm-activeLine': { backgroundColor: 'var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,.10))' },
  '.cm-gutters': { backgroundColor: 'transparent', color: 'var(--dsw-alias-label-tertiary, #8b8f98)', border: 'none', borderRight: '1px solid var(--dsw-alias-border-l2, rgba(255,255,255,.08))' },
  '.cm-activeLineGutter': { backgroundColor: 'var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,.12))' },
  '.cm-foldGutter span': { color: 'var(--dsw-alias-label-tertiary, #8b8f98)' },
  '.cm-matchingBracket': { backgroundColor: 'color-mix(in srgb, var(--dsw-alias-brand-primary, #79a9ff) 24%, transparent)', outline: '1px solid color-mix(in srgb, var(--dsw-alias-brand-primary, #79a9ff) 50%, transparent)' },
  '.cm-tooltip': { backgroundColor: 'var(--dsw-alias-bg-layer-1, #1c1e24)', border: '1px solid var(--dsw-alias-border-l2, rgba(255,255,255,.18))', color: 'var(--dsw-alias-label-primary, #f4f4f5)' },
  '.cm-panels': { backgroundColor: 'var(--dsw-alias-bg-layer-1, #1c1e24)', color: 'var(--dsw-alias-label-primary, #f4f4f5)', borderTop: '1px solid var(--dsw-alias-border-l2, rgba(255,255,255,.12))' },
  '.cm-panels input': { background: 'var(--dsw-alias-bg-layer-2, #20222a)', color: 'var(--dsw-alias-label-primary, #f4f4f5)', border: '1px solid var(--dsw-alias-border-l2, rgba(255,255,255,.16))', borderRadius: '6px', padding: '3px 8px' },
  '.cm-panels label, .cm-panels .cm-textfield-label, .cm-panels [cm-textfield-name="replace"]': { color: 'var(--dsw-alias-label-secondary, #b8bbc2)' },
  '.cm-searchMatch': { backgroundColor: 'color-mix(in srgb, var(--dsw-alias-brand-primary, #79a9ff) 30%, transparent)', outline: '1px solid color-mix(in srgb, var(--dsw-alias-brand-primary, #79a9ff) 55%, transparent)' },
  '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d29922) 40%, transparent)' },
  '.cm-selectionMatch': { backgroundColor: 'color-mix(in srgb, var(--dsw-alias-brand-primary, #79a9ff) 18%, transparent)' },
}, { dark: false })

/**
 * 显式 Markdown 语法高亮（用标准 lezer tags，避免依赖模糊的 .ͼx 类名）。
 * 颜色全部走 Harness Design Tokens，明暗自适应。
 */
const markdownHighlightStyle = HighlightStyle.define([
  { tag: cmTags.heading, color: 'var(--cm-heading, var(--dsw-alias-brand-primary, #79a9ff))', fontWeight: '700' },
  { tag: cmTags.heading1, color: 'var(--cm-heading, var(--dsw-alias-brand-primary, #79a9ff))', fontWeight: '800' },
  { tag: cmTags.heading2, color: 'var(--cm-heading, var(--dsw-alias-brand-primary, #79a9ff))', fontWeight: '700' },
  { tag: cmTags.strong, fontWeight: '700', color: 'var(--dsw-alias-label-primary, #f4f4f5)' },
  { tag: cmTags.emphasis, fontStyle: 'italic' },
  { tag: [cmTags.link, cmTags.url], color: 'var(--dsw-alias-brand-primary, #79a9ff)', textDecoration: 'underline' },
  { tag: cmTags.strikethrough, textDecoration: 'line-through', color: 'var(--dsw-alias-label-tertiary, #8b8f98)' },
  { tag: [cmTags.meta, cmTags.processingInstruction], color: 'var(--dsw-alias-label-tertiary, #8b8f98)' },
  { tag: [cmTags.string, cmTags.special(cmTags.string)], color: 'var(--cm-string, var(--dsw-alias-label-secondary, #b8bbc2))' },
  { tag: cmTags.monospace, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', color: '#e87b3e', background: 'color-mix(in srgb, var(--dsw-alias-label-secondary, #b8bbc2) 10%, transparent)', borderRadius: '4px', padding: '0 3px' },
  { tag: cmTags.blockComment, color: 'var(--dsw-alias-label-tertiary, #8b8f98)' },
  { tag: cmTags.processingInstruction, color: 'var(--dsw-alias-label-tertiary, #8b8f98)' },
  { tag: cmTags.list, color: 'var(--dsw-alias-label-secondary, #b8bbc2)' },
  { tag: cmTags.quote, color: 'var(--dsw-alias-label-secondary, #b8bbc2)', fontStyle: 'italic' },
  { tag: cmTags.attributeName, color: 'var(--dsw-alias-label-secondary, #b8bbc2)' },
  { tag: cmTags.keyword, color: 'var(--dsw-alias-brand-primary, #79a9ff)' },
  { tag: cmTags.comment, color: 'var(--dsw-alias-label-tertiary, #8b8f98)', fontStyle: 'italic' },
  { tag: cmTags.punctuation, color: 'var(--dsw-alias-label-secondary, #b8bbc2)' },
])

const MarkdownEditor = forwardRef<MarkdownEditorHandle, MarkdownEditorProps>(function MarkdownEditor(props, ref): React.ReactElement {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const viewRef = useRef<EditorView | null>(null)
  const onChangeRef = useRef(props.onChange)
  const onSelRef = useRef(props.onSelectionChange)
  onChangeRef.current = props.onChange
  onSelRef.current = props.onSelectionChange
  const lastEmittedRef = useRef(props.value)
  const syncingRef = useRef(false)
  const fmtRef = useRef(props.fontSize ?? 13.5)

  // 初始化 EditorView
  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const fontSizeCompartment = new Compartment()
    const initialValue = props.value
    const state = EditorState.create({
      doc: initialValue,
      extensions: [
        lineNumbers(), // 基础行号（可用 Compartment 关闭）
        history(),
        drawSelection(),
        highlightActiveLine(),
        highlightActiveLineGutter(),
        foldGutter(),
        indentOnInput(),
        bracketMatching(),
        syntaxHighlighting(markdownHighlightStyle),
        markdown({ base: markdownLanguage }),
        workspaceTheme,
        highlightSelectionMatches(),
        keymap.of([...defaultKeymap, ...historyKeymap, ...foldKeymap, ...searchKeymap, indentWithTab]),
        EditorView.lineWrapping,
        EditorView.updateListener.of((u) => {
          if (u.docChanged) {
            const text = u.state.doc.toString()
            lastEmittedRef.current = text
            if (!syncingRef.current) onChangeRef.current(text)
          }
          if (u.selectionSet || u.docChanged) {
            const main = u.state.selection.main
            onSelRef.current?.(main.from, main.to)
          }
        }),
        fontSizeCompartment.of(EditorView.theme({ '&': { fontSize: fmtRef.current + 'px' } })),
      ],
    })
    const view = new EditorView({ state, parent: host })
    viewRef.current = view
    // 初始选区回调
    onSelRef.current?.(0, 0)
    const onResize = (): void => view.requestMeasure()
    window.addEventListener('resize', onResize)
    const onScrollRef = props.onScroll
    // 源码滚动比例回调（供分屏同步）
    view.scrollDOM.addEventListener('scroll', () => {
      const el = view.scrollDOM
      const ratio = el.scrollHeight - el.clientHeight > 0 ? el.scrollTop / (el.scrollHeight - el.clientHeight) : 0
      onScrollRef?.(ratio)
    }, { passive: true })
    return () => {
      window.removeEventListener('resize', onResize)
      view.destroy()
      viewRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 外部 value 变化同步（不覆盖光标；仅当与内部不同才 dispatch）
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    const cur = view.state.doc.toString()
    if (cur !== props.value) {
      syncingRef.current = true
      try {
        view.dispatch({ changes: { from: 0, to: cur.length, insert: props.value } })
        lastEmittedRef.current = props.value
      } finally {
        syncingRef.current = false
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.value])

  useImperativeHandle(ref, () => ({
    undo: () => viewRef.current && undo(viewRef.current),
    redo: () => viewRef.current && redo(viewRef.current),
    focus: () => viewRef.current?.focus(),
    insertAtSelection: (text) => {
      const v = viewRef.current
      if (!v) return
      const { from, to } = v.state.selection.main
      v.dispatch({ changes: { from, to, insert: text } })
      v.focus()
    },
    getSelection: () => {
      const v = viewRef.current
      if (!v) return { from: 0, to: 0, text: '' }
      const { from, to } = v.state.selection.main
      return { from, to, text: v.state.sliceDoc(from, to) }
    },
    scrollToLine: (line) => {
      const v = viewRef.current
      if (!v) return
      const pos = v.state.doc.line(Math.max(1, line)).from
      v.dispatch({ effects: EditorView.scrollIntoView(pos, { y: 'center' }) })
    },
    getSelectionRect: () => {
      const v = viewRef.current
      if (!v) return null
      const { from, to } = v.state.selection.main
      if (from === to) return null
      try {
        const start = v.coordsAtPos(from)
        const end = v.coordsAtPos(to)
        if (!start || !end) return null
        const top = Math.min(start.top, end.top)
        const bottom = Math.max(start.bottom, end.bottom)
        const left = Math.min(start.left, end.left)
        return { top, left, height: Math.max(1, bottom - top) }
      } catch {
        return null
      }
    },
  }), [])

  const emitCurrentSelection = (): void => {
    const view = viewRef.current
    if (!view) return
    const { from, to } = view.state.selection.main
    onSelRef.current?.(from, to)
  }
  const style: React.CSSProperties = { height: '100%', fontSize: props.fontSize ?? undefined }

  return React.createElement('div', {
    ref: hostRef,
    className: 'obw-cm-host ' + (props.className ?? ''),
    style,
    onMouseUp: () => window.requestAnimationFrame(emitCurrentSelection),
    onKeyUp: () => window.requestAnimationFrame(emitCurrentSelection),
  })
})

export default MarkdownEditor
