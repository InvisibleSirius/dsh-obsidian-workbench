/**
 * MarkdownReadingView：阅读模式内容（Gate 1 集成）。
 * 组合：Properties（可折叠 frontmatter）+ MarkdownReader（AST 高保真渲染）。
 * 图片/嵌入/内链全部经 Vault 安全接口与回调，绝不直接拼接文件路径。
 */
import React, { useMemo } from 'react'
import { MarkdownReader, RenderHandlers } from '../markdown/renderer.js'
import { PropertiesPanel } from '../markdown/PropertiesPanel.js'
import { stripFrontmatter, parseFrontmatterProperties } from '../markdown/frontmatter.js'

export interface ReadingViewProps {
  content: string
  vaultId: string
  relPath: string
  /** 内链打开回填（由 Reader 提供）。 */
  handlers: RenderHandlers
  /** 是否渲染属性区（默认 true）。 */
  showProperties?: boolean
}

function MarkdownReadingViewContent(props: ReadingViewProps): React.ReactElement {
  const { content, vaultId, relPath, handlers, showProperties = true } = props
  const { hasFrontmatter, toLine } = useMemo(() => parseFrontmatterProperties(content ?? ''), [content])

  return React.createElement('div', { className: 'obw-reading-view', 'data-vault': vaultId, 'data-path': relPath },
    showProperties && hasFrontmatter && React.createElement(PropertiesPanel, { content: content ?? '' }),
    React.createElement('div', { className: 'obw-reading-body' },
      React.createElement(
        MarkdownReader,
        { content: hasFrontmatter ? stripFrontmatter(content ?? '', toLine) : (content ?? ''), vaultId, relPath, handlers },
      ),
    ),
  )
}

export const MarkdownReadingView = React.memo(MarkdownReadingViewContent)
