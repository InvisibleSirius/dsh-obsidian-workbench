/**
 * Markdown Reader 核心：react-markdown v10 + remark-gfm + Obsidian 插件 的受控组合。
 * - 解析：CommonMark/GFM 由 remark-parse/remark-gfm 完成（AST 优先）。
 * - Obsidian：wikilink/标签/callout/embed 由自定义 remark 插件转换为可审计 mdast 节点。
 * - 渲染：components 将元素映射到受控 React 组件；全部文本只经 text/children（天然转义）。
 * - 安全：skipHtml（原始 HTML 默认禁用）+ safeUrlTransform（协议白名单）。
 * - Embed：深度限制 + 循环检测由 context.depth/visited 沿递归传递，目标解析走 Vault 安全接口。
 */
import React, { useMemo } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { remarkObsidianWikilink } from './obsidian-wikilink.js'
import { remarkObsidianCallout } from './obsidian-callout.js'
import { remarkObsidianEmbed } from './obsidian-embed.js'
import { safeUrlTransform } from './sanitize.js'
import { MarkdownComponents, type ComponentContext } from './components.js'

export interface RenderHandlers {
  onWikilink?: (target: string, subpath?: string) => void
  /** 渲染图片时获取 Vault 附件 blob URL。 */
  resolveImage?: (target: string) => Promise<string | null>
  /**
   * 解析 note embed 目标。按约定返回：
   *  - string：目标笔记全文（已由 Vault 路径安全接口解析）。
   *  - null：未找到。
   *  - `__cycle__`：目标 = 当前笔记（自引用/循环）→ 阻断。
   * 也可返回 `{ nested: MarkdownReader }` 结构由调用方渲染，但默认采用全文字符串。
   */
  resolveEmbed?: (target: string, subpath?: string) => Promise<string | '__cycle__' | null>
}

export interface MarkdownReadProps {
  content: string
  vaultId?: string
  relPath?: string
  handlers: RenderHandlers
  enableAnchors?: boolean
  depth?: number
  visited?: string[]
}

/** 递归嵌入的深度上限与首轮注记。 */
export const EMBED_DEPTH_LIMIT = 4
export const EMBED_CYCLE_MARK = '__cycle__'
const EMPTY_VISITED: string[] = []

/**
 * MarkdownReader：只渲染一个文档实体；递归 embed 通过 content/depth/visited 实现。
 */
export function MarkdownReader(props: MarkdownReadProps): React.ReactElement {
  const {
    content,
    vaultId,
    relPath,
    handlers,
    enableAnchors = true,
    depth = 0,
    visited = EMPTY_VISITED,
  } = props

  const ctx: ComponentContext = useMemo(
    () => ({ vaultId, relPath, enableAnchors, depth, visited }),
    [vaultId, relPath, enableAnchors, depth, visited],
  )
  const components = useMemo(
    () => MarkdownComponents(handlers, ctx),
    [handlers, ctx],
  )
  const remarkPlugins = useMemo(
    () => [remarkGfm, remarkObsidianWikilink, remarkObsidianCallout, remarkObsidianEmbed],
    [],
  )

  return React.createElement(
    Markdown,
    { remarkPlugins, components, urlTransform: safeUrlTransform, skipHtml: true },
    content ?? '',
  )
}
