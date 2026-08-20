/**
 * Markdown v2 高保真阅读样式（Gate 1）。
 * 全部基于 Harness Design Tokens（--dsw-alias-*），明暗主题自适应。
 */

export const MARKDOWN_CSS = [
  // ── 文档正文容器 ──
  '.obw-reading-view { padding: 0; }',
  '.obw-reading-body { max-width: 800px; margin: 0 auto; padding: 8px 22px 48px; }',
  '.obw-reading-body>div>p:first-child, .obw-reading-body>div>:first-child { margin-top: 8px; }',
  // ── 标题 ──
  '.obw-heading { font-weight: 700; color: var(--dsw-alias-label-primary, #f4f4f5); scroll-margin-top: 56px; }',
  '.obw-heading-1 { font-size: 26px; line-height: 1.35; margin: 26px 0 12px; padding-bottom: 8px; border-bottom: 1px solid var(--dsw-alias-border-l2, rgba(255,255,255,.14)); }',
  '.obw-heading-2 { font-size: 22px; line-height: 1.4; margin: 24px 0 10px; }',
  '.obw-heading-3 { font-size: 18px; line-height: 1.45; margin: 20px 0 8px; }',
  '.obw-heading-4 { font-size: 16px; line-height: 1.5; margin: 16px 0 6px; }',
  '.obw-heading-5 { font-size: 14.5px; line-height: 1.5; margin: 14px 0 6px; }',
  '.obw-heading-6 { font-size: 13.5px; line-height: 1.5; margin: 12px 0 6px; color: var(--dsw-alias-label-secondary, #b8bbc2); }',
  // ── 段落与文本 ──
  '.obw-reading-body p { margin: 8px 0; line-height: 1.78; font-size: 15.5px; color: var(--dsw-alias-label-primary, #f4f4f5); overflow-wrap: break-word; word-break: break-word; }',
  '.obw-reading-body strong { font-weight: 700; color: var(--dsw-alias-label-primary, #f4f4f5); }',
  '.obw-reading-body em { font-style: italic; }',
  '.obw-reading-body del { color: var(--dsw-alias-label-tertiary, #8b8f98); }',
  '.obw-reading-body hr { border: none; border-top: 1px solid var(--dsw-alias-border-l2, rgba(255,255,255,.16)); margin: 18px 0; }',
  '.obw-reading-body>div>div:has(> h1) { }',
  // ── 行内代码 / 代码块 ──
  '.obw-reading-body code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 13px; background: var(--dsw-alias-bg-layer-2, rgba(128,128,128,.14)); border-radius: 5px; padding: 1px 5px; color: var(--dsw-alias-label-primary, #f4f4f5); }',
  '.obw-codeblock { margin: 12px 0; border: 1px solid var(--dsw-alias-border-l2, rgba(255,255,255,.12)); border-radius: 10px; background: var(--dsw-alias-bg-layer-2, #1c1e24); overflow: hidden; }',
  '.obw-codeblock-head { display: flex; align-items: center; justify-content: space-between; padding: 5px 10px; background: rgba(128,128,128,.08); border-bottom: 1px solid var(--dsw-alias-border-l2, rgba(255,255,255,.1)); }',
  '.obw-codeblock-lang { font-family: ui-monospace, Menlo, monospace; font-size: 11px; color: var(--dsw-alias-label-tertiary, #8b8f98); }',
  '.obw-codeblock-copy { border: 1px solid var(--dsw-alias-border-l2, rgba(255,255,255,.16)); background: var(--dsw-alias-bg-layer-2, #20222a); color: var(--dsw-alias-label-secondary, #b8bbc2); border-radius: 6px; padding: 1px 9px; font-size: 11px; cursor: pointer; }',
  '.obw-codeblock-copy:hover { border-color: var(--dsw-alias-brand-primary, #79a9ff); }',
  '.obw-codeblock-pre { margin: 0; padding: 12px 14px; overflow-x: auto; }',
  '.obw-codeblock-pre code { background: none; padding: 0; font-size: 13px; line-height: 1.65; }',
  // ── 引用块 ──
  '.obw-reading-body>div blockquote { border-left: 3px solid var(--dsw-alias-brand-primary, #79a9ff); margin: 12px 0; padding: 6px 14px; color: var(--dsw-alias-label-secondary, #b8bbc2); background: color-mix(in srgb, var(--dsw-alias-brand-primary, #79a9ff) 6%, transparent); border-radius: 0 8px 8px 0; }',
  '.obw-reading-body>div blockquote blockquote { background: transparent; }',
  // ── 列表 ──
  '.obw-reading-body ul, .obw-reading-body ol { margin: 8px 0; padding-left: 24px; }',
  '.obw-reading-body li { margin: 4px 0; line-height: 1.7; font-size: 15px; color: var(--dsw-alias-label-primary, #f4f4f5); }',
  '.obw-reading-body li>ul, .obw-reading-body li>ol { margin: 4px 0; }',
  '.obw-task-cb input[type=checkbox] { accent-color: var(--dsw-alias-brand-primary, #79a9ff); margin-right: 6px; }',
  // ── 表格 ──
  '.obw-table-wrap { overflow-x: auto; margin: 12px 0; border: 1px solid var(--dsw-alias-border-l2, rgba(255,255,255,.12)); border-radius: 10px; }',
  '.obw-table-wrap table { border-collapse: collapse; width: 100%; font-size: 13px; }',
  '.obw-table-wrap th, .obw-table-wrap td { border: 1px solid var(--dsw-alias-border-l2, rgba(255,255,255,.12)); padding: 7px 11px; text-align: left; white-space: nowrap; }',
  '.obw-table-wrap th { background: var(--dsw-alias-bg-layer-2, #20222a); font-weight: 600; color: var(--dsw-alias-label-secondary, #b8bbc2); }',
  // ── 链接 ──
  '.obw-link { color: var(--dsw-alias-brand-primary, #79a9ff); text-decoration: none; cursor: pointer; }',
  '.obw-link:hover { text-decoration: underline; }',
  '.obw-link-wikilink { border-bottom: 1px dashed color-mix(in srgb, var(--dsw-alias-brand-primary, #79a9ff) 55%, transparent); }',
  '.obw-link-wikilink:hover { text-decoration: none; border-bottom-style: solid; }',
  '.obw-link-blocked { color: var(--dsw-alias-state-warn-primary, #d29922); cursor: not-allowed; text-decoration: line-through; }',
  '.obw-link-self { color: var(--dsw-alias-label-secondary, #b8bbc2); }',
  '.obw-tag { display: inline-block; color: var(--dsw-alias-brand-primary, #79a9ff); background: color-mix(in srgb, var(--dsw-alias-brand-primary, #79a9ff) 12%, transparent); border-radius: 999px; padding: 0 8px; font-size: 12px; line-height: 1.6; }',
  // ── 图片 ──
  '.obw-img { max-width: 100%; border-radius: 10px; margin: 10px 0; display: block; }',
  '.obw-img-fallback, .obw-img-loading { display: inline-block; color: var(--dsw-alias-label-tertiary, #8b8f98); font-size: 12px; padding: 4px 8px; border: 1px dashed var(--dsw-alias-border-l2, rgba(255,255,255,.2)); border-radius: 8px; margin: 6px 0; }',
  // ── Callout（Gate 2：样式移至 styles/callout.ts，按类型 token 明暗两套）──
  // ── Note embed ──
  '.obw-embed { margin: 12px 0; border: 1px solid var(--dsw-alias-border-l2, rgba(255,255,255,.15)); border-radius: 10px; background: color-mix(in srgb, var(--dsw-alias-brand-primary, #79a9ff) 4%, transparent); }',
  '.obw-embed-tag { font-size: 11px; color: var(--dsw-alias-label-tertiary, #8b8f98); padding: 5px 12px; border-bottom: 1px solid var(--dsw-alias-border-l2, rgba(255,255,255,.1)); }',
  '.obw-embed .obw-reading-body { max-width: none; padding: 6px 14px 14px; }',
  '.obw-embed-loading, .obw-embed-missing, .obw-embed-err { margin: 10px 0; padding: 8px 12px; border-radius: 8px; font-size: 12px; color: var(--dsw-alias-label-tertiary, #8b8f98); border: 1px dashed var(--dsw-alias-border-l2, rgba(255,255,255,.2)); }',
  '.obw-embed-err { color: var(--dsw-alias-state-warn-primary, #d29922); border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d29922) 50%, transparent); }',
  // ── Properties（frontmatter 属性区，Gate 1C）──
  '.obw-properties { margin: 6px 0 14px; border: 1px solid var(--dsw-alias-border-l2, rgba(255,255,255,.12)); border-radius: 10px; overflow: hidden; }',
  '.obw-properties-head { display: flex; align-items: center; gap: 8px; padding: 8px 12px; cursor: pointer; background: var(--dsw-alias-bg-layer-2, #20222a); }',
  '.obw-properties-head:hover { background: color-mix(in srgb, var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,.15)) 60%, transparent); }',
  '.obw-properties-title { font-weight: 600; font-size: 13px; color: var(--dsw-alias-label-primary, #f4f4f5); }',
  '.obw-properties-count { font-size: 11px; color: var(--dsw-alias-label-tertiary, #8b8f98); }',
  '.obw-properties-toggle { margin-left: auto; font-size: 11px; color: var(--dsw-alias-label-secondary, #b8bbc2); }',
  '.obw-properties-body { padding: 6px 12px 10px; }',
  '.obw-prop-row { display: grid; grid-template-columns: 140px 1fr; gap: 12px; padding: 6px 0; border-bottom: 1px solid var(--dsw-alias-border-l2, rgba(255,255,255,.07)); align-items: baseline; }',
  '.obw-prop-row:last-child { border-bottom: none; }',
  '.obw-prop-key { font-size: 12px; color: var(--dsw-alias-label-secondary, #b8bbc2); font-weight: 500; }',
  '.obw-prop-scalar { font-size: 13px; color: var(--dsw-alias-label-primary, #f4f4f5); }',
  '.obw-prop-chips { display: flex; flex-wrap: wrap; gap: 6px; }',
  '.obw-prop-chip { font-size: 11px; color: var(--dsw-alias-brand-primary, #79a9ff); background: color-mix(in srgb, var(--dsw-alias-brand-primary, #79a9ff) 12%, transparent); border-radius: 999px; padding: 1px 9px; }',
  '.obw-prop-object-toggle { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--dsw-alias-label-secondary, #b8bbc2); cursor: pointer; }',
  '.obw-prop-object-body { margin-top: 6px; display: flex; flex-direction: column; gap: 4px; }',
  '.obw-prop-object-row { display: flex; gap: 12px; font-size: 12px; }',
  '.obw-prop-object-val { color: var(--dsw-alias-label-primary, #f4f4f5); }',
  '.obw-prop-empty-val { color: var(--dsw-alias-label-tertiary, #8b8f98); }',
  '.obw-properties-raw-toggle { margin-top: 8px; }',
  '.obw-properties-raw { margin: 6px 0 0; padding: 8px 10px; border-radius: 8px; background: var(--dsw-alias-bg-layer-2, #20222a); font-family: ui-monospace, Menlo, monospace; font-size: 11px; color: var(--dsw-alias-label-secondary, #b8bbc2); white-space: pre-wrap; overflow-x: auto; }',
  '.obw-prop-empty { font-size: 12px; color: var(--dsw-alias-label-tertiary, #8b8f98); padding: 6px 0; }',
  '.obw-btn-ghost { border-color: transparent; background: rgba(128,128,128,.08); }',
].join('\n')
