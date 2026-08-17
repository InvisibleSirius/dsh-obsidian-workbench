/**
 * “提问 + 上下文”统一命令构造（纯函数，可单测）。
 * Gate 1 修复：askNote / askHeading / askSelection 必须在同一操作中把
 * 对应范围的上下文与提问组装成一条 AskWithContextRequest，
 * 由 store.queueAskWithContext 单槽原子入队（一次 emit），
 * 消除此前 setPendingAsk + setPendingContextAdd 双槽更新竞态；
 * 用户不需要先手动点击“加入上下文”。
 */
import type { AskWithContextRequest, ContextAddItem } from './store.js'

export interface OutlineHeading {
  level: number
  text: string
  anchor: string
  line: number
}

export interface HeadingRange {
  heading: OutlineHeading
  /** 该标题覆盖区间的起始行（1-based，含） */
  startLine: number
  /** 该标题覆盖区间的结束行（1-based，含） */
  endLine: number
}

/** 由大纲计算每个标题的覆盖区间：到下一个标题前一行（或文末）为止。 */
export function headingRanges(outline: OutlineHeading[], totalLines: number): HeadingRange[] {
  const sorted = [...outline].sort((a, b) => a.line - b.line)
  const safeTotal = Math.max(1, Math.floor(totalLines) || 1)
  return sorted.map((h, i) => {
    const startLine = Math.max(1, h.line)
    const endLine = i + 1 < sorted.length
      ? Math.max(startLine, sorted[i + 1].line - 1)
      : Math.max(startLine, safeTotal)
    return { heading: h, startLine, endLine }
  })
}

/**
 * 定位“当前标题”：行号落在某标题区间内则命中；
 * 行号无效或不在任何区间内时回退到第一个标题；无标题返回 undefined。
 */
export function headingRangeForLine(outline: OutlineHeading[], totalLines: number, line?: number): HeadingRange | undefined {
  const ranges = headingRanges(outline, totalLines)
  if (!ranges.length) return undefined
  if (typeof line === 'number' && line >= 1) {
    const hit = ranges.find((r) => line >= r.startLine && line <= r.endLine)
    if (hit) return hit
  }
  return ranges[0]
}

/** 询问当前笔记：整篇笔记（仅 path）加入上下文 + 生成提问。 */
export function buildAskNoteCommand(raw: { title: string; relPath: string }): AskWithContextRequest {
  return {
    question: '请分析当前笔记「' + raw.title + '」（' + raw.relPath + '）的内容并回答我的问题：',
    withSelection: false,
    contextItems: [{ path: raw.relPath }],
    contextLabel: raw.relPath,
  }
}

/** 询问当前标题：对应标题覆盖范围（heading + startLine + endLine）加入上下文 + 生成提问。 */
export function buildAskHeadingCommand(raw: { title: string; relPath: string }, range: HeadingRange): AskWithContextRequest {
  return {
    question: '请分析当前笔记「' + raw.title + '」中标题「' + range.heading.text + '」（来源 ' + raw.relPath + ' 第 ' + range.startLine + '-' + range.endLine + ' 行）下的内容并回答我的问题：',
    withSelection: false,
    contextItems: [{
      path: raw.relPath,
      heading: range.heading.text,
      startLine: range.startLine,
      endLine: range.endLine,
    }],
    contextLabel: raw.relPath + ' # ' + range.heading.text,
  }
}

/** 询问选中文本：选中文本 + 起始行加入上下文 + 生成提问。 */
export function buildAskSelectionCommand(raw: { title: string; relPath: string }, selectionText: string, startLine: number): AskWithContextRequest {
  return {
    question: '请分析我在笔记「' + raw.title + '」中选中的这段文字（选中文本已加入上下文，见上方 chips，来源 ' + raw.relPath + ' 第 ' + startLine + ' 行附近）并回答我的问题：',
    withSelection: true,
    contextItems: [{ path: raw.relPath, selectionText, startLine }],
    contextLabel: raw.relPath + '（选中文本）',
  }
}

export type { AskWithContextRequest, ContextAddItem }
