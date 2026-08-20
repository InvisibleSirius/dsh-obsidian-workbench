/**
 * Callout 核心（纯逻辑，Node 可测）：类型→图标/标签/class 映射 + 头部/正文拆分。
 * 与 UI 分离：Callout.tsx 只负责把拆分结果渲染为 icon/title/content 三段结构。
 */
export type CalloutKind = 'info' | 'tip' | 'warning' | 'danger' | 'success'

export const CALLOUT_ICONS: Record<string, string> = {
  note: 'ℹ', warning: '⚠', tip: '💡', info: 'ℹ', danger: '⛔',
  important: '❗', success: '✔', question: '❓', fail: '✖', error: '✖',
  caution: '⚠', example: '✎', quote: '❝', abstract: '◫', bug: '✖', check: '✔', todo: '☑',
}

/** 未知类型回退：info 图标 + 小写原类型 class。 */
export function calloutIcon(type: string): string {
  return CALLOUT_ICONS[String(type ?? '').toLowerCase()] ?? 'ℹ'
}

/** 无标题时的默认标签（与 Obsidian 一致：显示类型名大写）。 */
export function calloutLabel(type: string): string {
  const t = String(type ?? '').toLowerCase()
  return t ? t.toUpperCase() : 'NOTE'
}

/** 归一化类型 class 后缀（未知类型保留小写原样）。 */
export function calloutClass(type: string): string {
  const t = String(type ?? '').toLowerCase()
  return t || 'note'
}

interface HeadCandidate {
  props?: Record<string, unknown> | null
}

/**
 * 把 hast/React 子节点拆分为 callout 头部（标题行）与正文。
 * 头部 = 第一个带 data-callout-head 属性的元素（由 remark 插件标记），
 * 只取其行内 children（剥掉外层 <p>），其余全部归入正文。
 * 纯函数、无 React 依赖：直接读取 { props } 形状，Node 环境可直接测试。
 */
export function splitCalloutChildren<T>(children: unknown): { head: T[]; body: T[] } {
  const list = Array.isArray(children) ? children : children == null ? [] : [children]
  const head: T[] = []
  const body: T[] = []
  let headTaken = false
  for (const child of list) {
    const el = child as HeadCandidate | null
    const isHead = !headTaken &&
      el != null &&
      typeof el === 'object' &&
      el.props != null &&
      (el.props as Record<string, unknown>)['data-callout-head'] != null
    if (isHead) {
      const inner = (el.props as { children?: unknown }).children
      if (inner != null) head.push(...(Array.isArray(inner) ? inner : [inner]) as T[])
      else head.push(child as T)
      headTaken = true
    } else {
      body.push(child as T)
    }
  }
  return { head, body }
}
