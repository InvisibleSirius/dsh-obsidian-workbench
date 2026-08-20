/**
 * alpha.3 验收展示页入口（dev-only，不进插件产物）。
 * 渲染真实组件（VaultCard / Callout）+ 真实 store 状态机（setVaultPhase 注入各阶段），
 * 覆盖：Vault 未连接/连接中/索引中/完成/错误；Callout info/warning/tip/danger/success + 无标题。
 * 明暗由 URL 参数 ?theme=light|dark 控制（写入 <html data-theme>，CSS tokens 切换）。
 * 构建：scripts/dev/tsdown.showcase.config.ts → recovery/alpha3-evidence/showcase.js
 */
import React from 'react'
import { createRoot } from 'react-dom/client'
import { Callout } from '../../src/client/markdown/Callout.js'
import { VaultCard } from '../../src/client/ui/VaultCard.js'
import { CALLOUT_CSS } from '../../src/client/styles/callout.js'
import { WORKSPACE_CSS } from '../../src/client/styles/workspace.js'
import { MARKDOWN_CSS } from '../../src/client/styles/markdown.js'
import { setVaultPhase } from '../../src/client/store.js'
import type { VaultSummary } from '../../src/client/api.js'

// ── 主题：?theme=dark → <html data-theme="dark">（CSS tokens 切换）──
const theme = /[?&]theme=(light|dark)/.exec(location.search)?.[1] ?? 'light'
document.documentElement.dataset.theme = theme
document.title = 'alpha.3 showcase · ' + theme

// ── 样式注入（与插件运行时同一份 token CSS）──
const style = document.createElement('style')
style.textContent = [
  CALLOUT_CSS,
  WORKSPACE_CSS,
  MARKDOWN_CSS,
  // 复刻 index.ts 基础按钮样式（展示页不经过插件入口）
  '.obw-btn { border: 1px solid var(--dsw-alias-border-l2, rgba(255,255,255,.16)); background: var(--dsw-alias-bg-layer-2, #20222a); color: var(--dsw-alias-label-primary, #f4f4f5); border-radius: 8px; padding: 4px 12px; font-size: 12.5px; cursor: pointer; }',
  '.obw-btn:hover { border-color: var(--dsw-alias-brand-primary, #79a9ff); }',
  '.obw-btn:disabled { opacity: .45; cursor: default; }',
  '.obw-btn-danger { color: var(--dsw-alias-state-error-primary, #ff8686); }',
  '.obw-showcase { max-width: 1100px; margin: 0 auto; padding: 24px 30px 80px; font-family: -apple-system, "PingFang SC", "Segoe UI", sans-serif; }',
  '.obw-showcase h1 { font-size: 20px; margin: 0 0 4px; color: var(--dsw-alias-label-primary, #f4f4f5); }',
  '.obw-showcase .sub { font-size: 12px; color: var(--dsw-alias-label-tertiary, #8b8f98); margin: 0 0 18px; }',
  '.obw-showcase h2 { font-size: 15px; margin: 26px 0 8px; color: var(--dsw-alias-label-primary, #f4f4f5); border-bottom: 1px solid var(--dsw-alias-border-l2, rgba(255,255,255,.14)); padding-bottom: 6px; }',
  '.obw-showcase .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px 22px; }',
  '.obw-showcase .card-tag { font-size: 11px; color: var(--dsw-alias-label-tertiary, #8b8f98); margin: 2px 0 4px; }',
  'body { background: var(--dsw-alias-bg-layer-1, #14151a); margin: 0; }',
].join('\n')
document.head.append(style)

// ── Vault 状态机注入（真实 store 快照；不发起任何网络请求）──
const now = Date.now()
setVaultPhase('v-disconnected', { phase: 'disconnected' })
setVaultPhase('v-connecting', { phase: 'connecting', startedAt: now - 1200 })
setVaultPhase('v-indexing', { phase: 'indexing', startedAt: now - 5000, indexingStartedAt: now - 3400, files: 37, headings: 9 })
setVaultPhase('v-connected', {
  phase: 'connected',
  startedAt: now - 9000,
  indexingStartedAt: now - 8600,
  finishedAt: now - 2200,
  lastIndexAt: now - 2200,
  files: 128,
  headings: 42,
})
setVaultPhase('v-error', {
  phase: 'error',
  error: 'Vault 目录不可读：/Users/me/PrivateVault（权限不足）',
  startedAt: now - 12000,
  indexingStartedAt: now - 11800,
  finishedAt: now - 11500,
})

const vaults: VaultSummary[] = [
  { id: 'v-disconnected', name: '未连接 · 归档库', path: '/Users/me/ArchiveVault', confirmed: true, allowWrite: false, active: false, stats: null },
  { id: 'v-connecting', name: '连接中 · 工作库', path: '/Users/me/WorkVault', confirmed: true, allowWrite: false, active: false, stats: null },
  { id: 'v-indexing', name: '索引中 · 资料库', path: '/Users/me/MaterialsVault', confirmed: true, allowWrite: false, active: false, stats: null },
  { id: 'v-connected', name: '已连接 · 主笔记库', path: '/Users/me/MainVault', confirmed: true, allowWrite: true, active: true, stats: { files: 128, headings: 42, backend: 'sqlite', lastSyncAt: now - 2200 } },
  { id: 'v-error', name: '错误 · 私密库', path: '/Users/me/PrivateVault', confirmed: true, allowWrite: false, active: false, stats: null },
]

const rich = React.createElement('p', {},
  '正文支持 ',
  React.createElement('strong', {}, '加粗'),
  '、',
  React.createElement('a', { href: 'https://example.com', className: 'obw-link' }, '链接'),
  ' 与列表：',
)
const list = React.createElement('ul', {},
  React.createElement('li', {}, '第一项'),
  React.createElement('li', {}, '第二项（含 ',
    React.createElement('strong', {}, '强调'),
    '）',
    React.createElement('ul', {}, React.createElement('li', {}, '嵌套子项')),
  ),
)

const calloutDemo = (type: string, title: string, body?: React.ReactNode): React.ReactNode => {
  const demoBody = body ?? React.createElement(React.Fragment, null, rich, list)
  return React.createElement('div', { style: { marginBottom: 10 } },
    React.createElement('div', { className: 'card-tag' }, '[' + type.toUpperCase() + ']' + (title ? ' ' + title : '（无标题）')),
    React.createElement(Callout, { 'data-callout-type': type, 'data-callout-title': title },
      title ? React.createElement('p', { 'data-callout-head': '1' }, title) : null,
      demoBody,
    ),
  )
}

function Section(props: { title: string; children: React.ReactNode }): React.ReactElement {
  return React.createElement(React.Fragment, null,
    React.createElement('h2', {}, props.title),
    props.children,
  )
}

const root = document.getElementById('root') as HTMLElement
createRoot(root).render(
  React.createElement('div', { className: 'obw-showcase' },
    React.createElement('h1', {}, 'dsh-obsidian-workbench 1.1.0-alpha.3 · Product Polish 验收'),
    React.createElement('p', { className: 'sub' }, '主题：' + theme + '（?theme=light|dark 切换）· 真实组件 + 真实 store 状态机 · 无真实 Vault、无网络请求'),
    React.createElement(Section, { title: 'Vault 状态机（未连接 / 连接中 / 索引中 / 完成 / 错误）' },
      React.createElement('div', { className: 'grid' },
        vaults.map((v) => React.createElement('div', { key: v.id },
          React.createElement(VaultCard, {
            vault: v,
            onRebuild: () => {},
            onRemove: () => {},
            onToggleWrite: () => {},
            confirmRemove: false,
          }),
        )),
      ),
    ),
    React.createElement(Section, { title: 'Callout（info / warning / tip / danger / success + 无标题，明暗同套 tokens）' },
      React.createElement('div', { className: 'obw-reading-body' },
        React.createElement('div', {},
          calloutDemo('info', '信息', React.createElement('p', {}, '普通提示信息。')),
          calloutDemo('warning', '警告', React.createElement('p', {}, '操作前请注意风险。')),
          calloutDemo('tip', '提示', null),
          calloutDemo('danger', '危险', React.createElement('p', {}, '此操作不可撤销。')),
          calloutDemo('success', '成功', React.createElement('p', {}, '操作已完成。')),
          React.createElement('div', { style: { marginBottom: 10 } },
            React.createElement('div', { className: 'card-tag' }, '[TIP]（无标题）'),
            React.createElement(Callout, { 'data-callout-type': 'tip' }, React.createElement('p', {}, '无标题 callout 显示类型默认标签。')),
          ),
        ),
      ),
    ),
  ),
)
