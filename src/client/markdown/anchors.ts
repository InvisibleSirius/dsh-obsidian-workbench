/**
 * 标题锚点与定位工具（纯函数，与宿主 slugifyHeading 语义一致，
 * 保证渲染器生成的 data-anchor 与 host outline.anchor 匹配）。
 */
export function slugifyHeading(text: string): string {
  return String(text ?? '')
    .replace(/[*_~\u0060]/g, '')
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

/** 从渲染内容（文本）生成稳定 DOM id（锚点定位用）。 */
export function headingDomId(anchor: string): string {
  return 'obw-h-' + anchor
}
