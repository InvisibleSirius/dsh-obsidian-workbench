/**
 * dsh-obsidian-workbench client 插件。
 * 注册点：
 *  - shell.overlay（list）：左右抽屉 + 悬浮开关按钮（不触碰任何 core 布局）
 *  - conversation.input.left（list）：打开工作台的输入框按钮
 *  - conversation.input.dock（list）：上下文 chips + 预算条
 *  - conversation.chat.turnTail（chain）：回答中的 [vault:...] 来源卡片
 *  - settings.section（list）：Vault 配置页
 *  - sidebar.footer.action（list）：侧栏底部入口按钮
 */
import { WorkbenchOverlay } from './ui/Workbench.js'
import { InputButton } from './ui/InputButton.js'
import { ContextDock } from './ui/ContextDock.js'
import { CitationsTail, citationsDefinition, selectVaultCitations } from './ui/CitationsTail.js'
import { SettingsPage } from './ui/SettingsPage.js'
import { FooterButton } from './ui/FooterButton.js'
import { MARKDOWN_CSS } from './styles/markdown.js'
import { CALLOUT_CSS } from './styles/callout.js'
import { WORKSPACE_CSS } from './styles/workspace.js'

interface ClientContext {
  slots: {
    inject(name: string, factory: () => () => void): () => void
    register(options: Record<string, unknown>, component: unknown): () => void
  }
  conversationEvents?: { register(def: unknown): () => void }
  effect(fn: () => void | (() => void), label?: string): void
  on?(event: string, listener: (...args: any[]) => void): () => void
}

export const inject = ['slots', 'conversationEvents']

export const CSS = [
  '.obw-root { all: initial; }',
  '[data-obw-layout-bridge] { --obw-z-dock: 20; --obw-z-sticky: 30; --obw-z-selection: 40; --obw-z-popover: 50; --obw-z-modal: 60; --obw-z-toast: 70; --obw-motion-instant: 80ms; --obw-motion-fast: 120ms; --obw-motion-panel: 200ms; --obw-motion-focus: 240ms; --obw-ease-standard: cubic-bezier(.2,.8,.2,1); grid-template-columns: var(--obw-left-inset, 280px) minmax(0, 1fr) var(--obw-right-inset, 0px) !important; transition: grid-template-columns var(--obw-motion-panel) var(--obw-ease-standard); }',
  '[data-obw-layout-bridge][data-obw-layout-dragging], [data-obw-layout-bridge][data-obw-layout-dragging] .obw-drawer { transition: none !important; }',
  '.obw-overlay { width: 100%; height: 100%; pointer-events: none; }',
  '.obw-drawer { position: absolute; top: 0; bottom: 0; z-index: var(--obw-z-dock, 20); display: flex; flex-direction: column; pointer-events: auto;',
  "background: var(--dsw-alias-bg-layer-1, #17181d); border: 1px solid var(--dsw-alias-border-l2, rgba(255,255,255,.12));",
  'box-shadow: 0 12px 40px rgba(0,0,0,.35); font-size: 13px; color: var(--dsw-alias-label-primary, #f4f4f5); transition: width var(--obw-motion-panel, 200ms) var(--obw-ease-standard, cubic-bezier(.2,.8,.2,1)), left var(--obw-motion-panel, 200ms) var(--obw-ease-standard, cubic-bezier(.2,.8,.2,1)); }',
  '.obw-drawer-left { left: 0; width: var(--obw-left-panel-width, 300px) !important; border-left: none; }',
  '.obw-drawer-right { right: 0; width: var(--obw-doc-width, 560px) !important; border-right: none; }',
  '.obw-drawer-focus { left: var(--obw-left-inset, 0px); right: 0; width: auto !important; transition-duration: var(--obw-motion-focus, 240ms) !important; }',
  '.obw-head { display: flex; align-items: center; gap: 8px; padding: 10px 12px; border-bottom: 1px solid var(--dsw-alias-border-l2, rgba(255,255,255,.12)); flex: none; }',
  '.obw-title { font-weight: 600; font-size: 13px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }',
  '.obw-btn { border: 1px solid var(--dsw-alias-border-l2, rgba(255,255,255,.16)); background: var(--dsw-alias-bg-layer-2, #20222a);',
  'color: var(--dsw-alias-label-primary, #f4f4f5); border-radius: 8px; padding: 3px 9px; font-size: 12px; cursor: pointer; white-space: nowrap; }',
  '.obw-btn:hover { border-color: var(--dsw-alias-brand-primary, #79a9ff); }',
  '.obw-btn:disabled { opacity: .45; cursor: default; }',
  '.obw-btn-danger { color: var(--dsw-alias-state-error-primary, #ff8686); }',
  '.obw-scroll { flex: 1; overflow-y: auto; padding: 8px; }',
  '.obw-row { display: flex; align-items: center; gap: 6px; padding: 4px 8px; border-radius: 7px; cursor: pointer; }',
  '.obw-row:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,.16)); }',
  '.obw-row-active { background: color-mix(in srgb, var(--dsw-alias-brand-primary, #79a9ff) 14%, transparent); }',
  '.obw-dir { color: var(--dsw-alias-label-secondary, #b8bbc2); }',
  '.obw-file { color: var(--dsw-alias-label-primary, #f4f4f5); }',
  '.obw-muted { color: var(--dsw-alias-label-tertiary, #8b8f98); font-size: 11px; }',
  '.obw-tabs { display: flex; gap: 2px; padding: 6px 8px; border-bottom: 1px solid var(--dsw-alias-border-l2, rgba(255,255,255,.1)); }',
  '.obw-tab { padding: 3px 10px; border-radius: 7px; cursor: pointer; font-size: 12px; color: var(--dsw-alias-label-secondary, #b8bbc2); }',
  '.obw-tab-active { background: var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,.2)); color: var(--dsw-alias-label-primary, #f4f4f5); }',
  '.obw-input { width: 100%; box-sizing: border-box; background: var(--dsw-alias-bg-layer-2, #20222a); color: var(--dsw-alias-label-primary, #f4f4f5);',
  'border: 1px solid var(--dsw-alias-border-l2, rgba(255,255,255,.16)); border-radius: 8px; padding: 5px 9px; font-size: 12px; outline: none; }',
  '.obw-input:focus { border-color: var(--dsw-alias-brand-primary, #79a9ff); }',
  '.obw-resizer { position: absolute; top: 0; bottom: 0; width: 6px; cursor: col-resize; z-index: var(--obw-z-sticky, 30); }',
  '.obw-resizer-left { right: -3px; }',
  '.obw-resizer-right { left: -3px; }',
  '.obw-toggle { position: absolute; z-index: var(--obw-z-sticky, 30); top: 50%; width: 30px; height: 56px; transform: translateY(-50%); pointer-events: auto;',
  'border: 1px solid var(--dsw-alias-border-l2, rgba(255,255,255,.16)); background: var(--dsw-alias-bg-layer-2, #23252d);',
  'color: var(--dsw-alias-label-secondary, #b8bbc2); border-radius: 0 10px 10px 0; cursor: pointer; font-size: 12px; padding: 0; }',
  '.obw-toggle-left { left: 0; }',
  '.obw-toggle-right { right: 0; border-radius: 10px 0 0 10px; }',
  '.obw-toggle:hover { color: var(--dsw-alias-brand-primary, #79a9ff); }',
  '@media (prefers-reduced-motion: reduce) { [data-obw-layout-bridge], [data-obw-layout-bridge] *, .obw-overlay, .obw-overlay * { transition-duration: 0ms !important; animation-duration: 0ms !important; animation-iteration-count: 1 !important; scroll-behavior: auto !important; } }',
  '.obw-reader { display: flex; flex-direction: column; height: 100%; }',
  '.obw-md { padding: 4px 14px 28px; line-height: 1.65; overflow-wrap: anywhere; }',
  '.obw-md h1,.obw-md h2,.obw-md h3,.obw-md h4,.obw-md h5,.obw-md h6 { margin: 14px 0 6px; line-height: 1.3; }',
  '.obw-md h1 { font-size: 20px; border-bottom: 1px solid var(--dsw-alias-border-l2, rgba(255,255,255,.14)); padding-bottom: 4px; }',
  '.obw-md h2 { font-size: 17px; } .obw-md h3 { font-size: 15px; }',
  '.obw-md p { margin: 5px 0; }',
  '.obw-md pre { background: var(--dsw-alias-bg-layer-2, #1c1e24); border: 1px solid var(--dsw-alias-border-l2, rgba(255,255,255,.1)); border-radius: 9px; padding: 9px 11px; overflow-x: auto; }',
  '.obw-md code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; background: rgba(128,128,128,.14); border-radius: 4px; padding: 0 4px; }',
  '.obw-md pre code { background: none; padding: 0; }',
  '.obw-md blockquote { border-left: 3px solid var(--dsw-alias-brand-primary, #79a9ff); margin: 6px 0; padding: 2px 10px; color: var(--dsw-alias-label-secondary, #b8bbc2); background: rgba(128,128,128,.06); }',
  '.obw-md table { border-collapse: collapse; margin: 8px 0; font-size: 12px; }',
  '.obw-md th,.obw-md td { border: 1px solid var(--dsw-alias-border-l2, rgba(255,255,255,.18)); padding: 4px 9px; }',
  '.obw-md ul,.obw-md ol { margin: 4px 0; padding-left: 22px; }',
  '.obw-md a { color: var(--dsw-alias-brand-primary, #79a9ff); cursor: pointer; text-decoration: none; }',
  '.obw-md a:hover { text-decoration: underline; }',
  '.obw-md hr { border: none; border-top: 1px solid var(--dsw-alias-border-l2, rgba(255,255,255,.16)); margin: 10px 0; }',
  '.obw-md span[data-tag] { color: var(--dsw-alias-brand-primary, #79a9ff); background: color-mix(in srgb, var(--dsw-alias-brand-primary, #79a9ff) 12%, transparent); border-radius: 6px; padding: 0 5px; font-size: 11px; }',
  '.obw-frontmatter { border: 1px dashed var(--dsw-alias-border-l2, rgba(255,255,255,.22)); border-radius: 9px; padding: 7px 10px; margin-bottom: 10px; font-size: 12px; background: rgba(128,128,128,.05); }',
  '.obw-fm-title { color: var(--dsw-alias-label-tertiary, #8b8f98); font-size: 11px; margin-bottom: 4px; }',
  '.obw-fm-key { color: var(--dsw-alias-label-secondary, #b8bbc2); margin-right: 8px; font-family: ui-monospace, Menlo, monospace; }',
  '.obw-toc { border-bottom: 1px solid var(--dsw-alias-border-l2, rgba(255,255,255,.1)); padding: 6px 10px; display: flex; gap: 6px; flex-wrap: wrap; }',
  '.obw-toc-item { font-size: 11px; cursor: pointer; color: var(--dsw-alias-label-secondary, #b8bbc2); border-radius: 6px; padding: 1px 7px; }',
  '.obw-toc-item:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,.16)); }',
  '.obw-chipbar { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; padding: 2px 0; }',
  '.obw-chip { display: inline-flex; align-items: center; gap: 6px; border: 1px solid var(--dsw-alias-border-l2, rgba(255,255,255,.18));',
  'background: var(--dsw-alias-bg-layer-2, #20222a); border-radius: 999px; padding: 2px 8px 2px 10px; font-size: 11px; max-width: 340px; }',
  '.obw-chip-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
  '.obw-chip-x { cursor: pointer; color: var(--dsw-alias-label-tertiary, #8b8f98); font-size: 12px; padding: 0 2px; }',
  '.obw-chip-x:hover { color: var(--dsw-alias-state-error-primary, #ff8686); }',
  '.obw-budget { font-size: 11px; color: var(--dsw-alias-label-tertiary, #8b8f98); white-space: nowrap; }',
  '.obw-budget-over { color: var(--dsw-alias-state-warn-primary, #d29922); }',
  '.obw-cite { border: 1px solid var(--dsw-alias-border-l2, rgba(255,255,255,.16)); border-radius: 10px; padding: 6px 10px; margin: 4px 0; display: flex; gap: 8px; align-items: center; background: var(--dsw-alias-bg-layer-2, #20222a); }',
  '.obw-cite-path { font-family: ui-monospace, Menlo, monospace; font-size: 11px; color: var(--dsw-alias-label-secondary, #b8bbc2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; }',
  '.obw-actions { display: flex; gap: 6px; flex-wrap: wrap; padding: 6px 10px; border-top: 1px solid var(--dsw-alias-border-l2, rgba(255,255,255,.1)); }',
  '.obw-pathbar { font-family: ui-monospace, Menlo, monospace; font-size: 11px; color: var(--dsw-alias-label-tertiary, #8b8f98); padding: 4px 10px; border-bottom: 1px solid var(--dsw-alias-border-l2, rgba(255,255,255,.08)); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }',
  '.obw-warn { color: var(--dsw-alias-state-warn-primary, #d29922); font-size: 11px; padding: 2px 10px; }',
  '.obw-backlinks { margin-top: 14px; border-top: 1px solid var(--dsw-alias-border-l2, rgba(255,255,255,.1)); padding-top: 6px; }',
  '.obw-backlinks-title { font-size: 11px; font-weight: 600; color: var(--dsw-alias-label-secondary, #b8bbc2); padding: 2px 4px 6px; }',
  '.obw-backlink-row { display: flex; flex-direction: column; gap: 2px; padding: 4px 8px; border-radius: 7px; cursor: pointer; }',
  '.obw-backlink-row:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,.16)); }',
  '.obw-backlink-path { font-size: 11px; color: var(--dsw-alias-brand-primary, #79a9ff); }',
  '.obw-backlink-display { font-size: 11px; color: var(--dsw-alias-label-tertiary, #8b8f98); }',
  '.obw-hr { border-top: 1px solid var(--dsw-alias-border-l2, rgba(255,255,255,.12)); margin: 10px 0; }',
  '.obw-editor { flex: 1; width: 100%; box-sizing: border-box; background: var(--dsw-alias-bg-layer-2, #20222a); color: var(--dsw-alias-label-primary, #f4f4f5);',
  'border: none; resize: none; padding: 12px 14px; font-family: ui-monospace, Menlo, monospace; font-size: 12.5px; line-height: 1.65; outline: none; }',
  '.obw-editor-toolbar { display: flex; gap: 6px; align-items: center; padding: 6px 10px; border-bottom: 1px solid var(--dsw-alias-border-l2, rgba(255,255,255,.1)); }',
  '.obw-dirty-tag { font-size: 11px; color: var(--dsw-alias-state-warn-primary, #d29922); }',
  '.obw-banner-warn { display: flex; gap: 8px; align-items: center; padding: 6px 10px; background: rgba(210,153,34,.12); border-bottom: 1px solid rgba(210,153,34,.3); font-size: 12px; color: var(--dsw-alias-state-warn-primary, #d29922); }',
  '.obw-conflict { margin: 8px 10px; border: 1px solid rgba(255,134,134,.45); border-radius: 10px; padding: 8px 10px; font-size: 12px; background: rgba(255,134,134,.08); }',
  '.obw-conflict-actions { display: flex; gap: 8px; margin-top: 6px; flex-wrap: wrap; }',
  '.obw-conflict-pre { max-height: 180px; overflow: auto; margin: 8px 0 0; padding: 8px; border-radius: 8px; background: rgba(0,0,0,.25); font-family: ui-monospace, Menlo, monospace; font-size: 11px; white-space: pre-wrap; }',
  // AI Proposal 兼容卡片基础样式（紧凑审查样式在 workspace.ts）
  '.obw-proposals { margin: 0 10px; display: flex; flex-direction: column; gap: 8px; }',
  '.obw-proposal { border: 1px solid var(--dsw-alias-border-l2, rgba(255,255,255,.18)); border-radius: 10px; padding: 8px 10px; background: var(--dsw-alias-bg-layer-2, #20222a); }',
  '.obw-proposal-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px; }',
  '.obw-proposal-reason { font-size: 12px; font-weight: 600; color: var(--dsw-alias-brand-primary, #79a9ff); }',
  '.obw-proposal-block { margin-bottom: 6px; }',
  '.obw-proposal-label { font-size: 11px; color: var(--dsw-alias-label-tertiary, #8b8f98); margin-bottom: 2px; }',
  '.obw-proposal-pre { max-height: 140px; overflow: auto; margin: 0; padding: 6px 8px; border-radius: 8px; background: rgba(0,0,0,.25); font-family: ui-monospace, Menlo, monospace; font-size: 11px; white-space: pre-wrap; }',
  '.obw-proposal-old { border-left: 3px solid rgba(255,134,134,.6); }',
  '.obw-proposal-new { border-left: 3px solid rgba(86,188,120,.6); }',
  '.obw-proposal-actions { display: flex; gap: 8px; margin-top: 6px; }',
  '.obw-diff { max-height: 160px; overflow: auto; border-radius: 8px; background: rgba(0,0,0,.25); padding: 4px 0; font-family: ui-monospace, Menlo, monospace; font-size: 11px; white-space: pre-wrap; }',
  '.obw-diff-line { padding: 0 8px; }',
  '.obw-diff-del { background: rgba(255,134,134,.14); color: #ff9d9d; }',
  '.obw-diff-add { background: rgba(86,188,120,.14); color: #8fd6a4; }',
  '.obw-diff-same { color: var(--dsw-alias-label-tertiary, #8b8f98); }',
  MARKDOWN_CSS,
  CALLOUT_CSS,
  WORKSPACE_CSS,
].join('\n')

export function apply(ctx: ClientContext): void {
  const tag = document.createElement('style')
  tag.textContent = CSS
  document.head.append(tag)

  ctx.effect(() => {
    const offDef = ctx.conversationEvents
      ? ctx.conversationEvents.register(citationsDefinition)
      : () => {}

    const offOverlay = ctx.slots.inject('shell.overlay', () => ctx.slots.register({
      name: 'shell.overlay',
      id: 'obsidian-workbench-overlay',
      order: 90,
      label: 'Obsidian 研究工作台',
    }, WorkbenchOverlay))

    const offInput = ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
      name: 'conversation.input.left',
      id: 'obsidian-workbench-input',
      order: 15,
      label: 'Obsidian 笔记',
    }, InputButton))

    const offDock = ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
      name: 'conversation.input.dock',
      id: 'obsidian-workbench-context',
      order: 10,
      label: 'Obsidian 上下文',
    }, ContextDock))

    const offTail = ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({
      name: 'conversation.chat.turnTail',
      select: selectVaultCitations,
    }, CitationsTail))

    const offSettings = ctx.slots.inject('settings.section', () => ctx.slots.register({
      name: 'settings.section',
      id: 'obsidian-workbench-settings',
      order: 55,
      label: 'Obsidian 工作台',
    }, SettingsPage))

    const offFooter = ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
      name: 'sidebar.footer.action',
      id: 'obsidian-workbench-footer',
      order: 30,
      label: 'Obsidian 笔记',
    }, FooterButton))

    return () => {
      offDef()
      offOverlay()
      offInput()
      offDock()
      offTail()
      offSettings()
      offFooter()
      tag.remove()
    }
  }, 'dsh-obsidian-workbench: client registration')
}
