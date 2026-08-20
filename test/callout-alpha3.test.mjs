/**
 * Gate 2 / alpha.3：Callout 渲染修复测试。
 * 覆盖：标题/无标题、多行内容、嵌套列表、Markdown 加粗、链接、暗色/明色 CSS tokens、
 * 头部/正文拆分逻辑（icon/title/content 三段结构）。
 * AST 层用 unified + remark 插件；CSS 断言直接读 CALLOUT_CSS；拆分逻辑走纯函数。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import { visit } from 'unist-util-visit'
import React from 'react'

import { remarkObsidianCallout, normalizeCalloutType } from '../lib/client/markdown/obsidian-callout.js'
import { CALLOUT_CSS } from '../lib/client/styles/callout.js'
import {
  calloutIcon,
  calloutLabel,
  calloutClass,
  splitCalloutChildren,
} from '../lib/client/markdown/callout-core.js'

function parseMd(md) {
  const proc = unified().use(remarkParse).use(remarkGfm).use(remarkObsidianCallout)
  const tree = proc.parse(md)
  return proc.runSync(tree)
}

function collect(tree, type) {
  const out = []
  visit(tree, type, (n) => out.push(n))
  return out
}

function textOf(children) {
  let out = ''
  for (const c of children ?? []) {
    if (c.type === 'text') out += c.value ?? ''
    else out += textOf(c.children)
  }
  return out
}

function calloutOf(tree) {
  const quotes = collect(tree, 'blockquote')
  assert.equal(quotes.length, 1, '应有且仅有一个 blockquote（callout）')
  assert.equal(quotes[0].data?.hName, 'obw-callout', '应标记 obw-callout')
  return quotes[0]
}

function allTexts(tree) {
  const out = []
  visit(tree, 'text', (n) => out.push(n.value ?? ''))
  return out
}

// ── 一、标题 / 无标题 / 类型 ──

test('> [!INFO] 标题：头段落剥离标记并标记为 head，标题与正文分离', () => {
  const tree = parseMd('> [!INFO] 标题\n> 内容')
  const quote = calloutOf(tree)
  assert.equal(quote.data?.hProperties?.['data-callout-type'], 'info')
  assert.equal(quote.data?.hProperties?.['data-callout-has-title'], '1')
  assert.equal(quote.data?.hProperties?.['data-callout-title'], '标题')

  const first = quote.children[0]
  assert.equal(first.type, 'paragraph')
  assert.equal(first.data?.hProperties?.['data-callout-head'], '1', '标题段应标记 data-callout-head')
  assert.equal(textOf(first.children), '标题', '标题段文本 = 去掉标记后的剩余内容')

  const body = quote.children[1]
  assert.equal(body.type, 'paragraph')
  assert.equal(textOf(body.children), '内容', '正文独立成段')

  // 标记不应残留在任何文本节点（旧实现会把 [!INFO] 重复渲染进正文）
  for (const t of allTexts(tree)) assert.ok(!t.includes('[!INFO]'), '正文不应残留 callout 标记')
})

test('> [!WARNING] 标题 / [!SUCCESS] **加粗标题**：类型归一化 + 标题行内格式保留', () => {
  const warn = calloutOf(parseMd('> [!WARNING] 注意\n> 内容'))
  assert.equal(warn.data?.hProperties?.['data-callout-type'], 'warning')
  assert.equal(textOf(warn.children[0].children), '注意')

  const ok = calloutOf(parseMd('> [!SUCCESS] **重点**\n> 正文'))
  assert.equal(ok.data?.hProperties?.['data-callout-type'], 'success')
  assert.equal(ok.data?.hProperties?.['data-callout-has-title'], '1')
  // 标题行内加粗保留为 strong 节点（渲染层展示加粗标题）
  const headPara = ok.children[0]
  const strong = headPara.children.find((c) => c.type === 'strong')
  assert.ok(strong, '标题加粗应保留 strong 节点')
  assert.equal(textOf([strong]), '重点')
})

test('> [!TIP] 无标题：头段落整段移除，正文从下一行开始', () => {
  const tree = parseMd('> [!TIP]\n> 内容')
  const quote = calloutOf(tree)
  assert.equal(quote.data?.hProperties?.['data-callout-has-title'], '0')
  assert.equal(quote.data?.hProperties?.['data-callout-title'], undefined)
  // 不应存在 data-callout-head 段落
  const heads = quote.children.filter((c) => c.data?.hProperties?.['data-callout-head'] === '1')
  assert.equal(heads.length, 0, '无标题时不产生头部段落')
  assert.equal(quote.children.length, 1)
  assert.equal(textOf(quote.children[0].children), '内容')
})

test('normalizeCalloutType：五类核心类型 + 自定义回退', () => {
  assert.equal(normalizeCalloutType('[!INFO]'), 'info')
  assert.equal(normalizeCalloutType('[!TIP]'), 'tip')
  assert.equal(normalizeCalloutType('[!WARNING]'), 'warning')
  assert.equal(normalizeCalloutType('[!DANGER]'), 'danger')
  assert.equal(normalizeCalloutType('[!SUCCESS]'), 'success')
  assert.equal(normalizeCalloutType('[!CUSTOM-X]'), 'custom-x')
  assert.equal(normalizeCalloutType('普通引用'), '')
})

// ── 二、内容形态 ──

test('多行内容合并为一个段落（不含标记行）', () => {
  const tree = parseMd('> [!DANGER]\n> 第一行\n> 第二行')
  const quote = calloutOf(tree)
  assert.equal(quote.children.length, 1)
  const para = quote.children[0]
  assert.equal(para.type, 'paragraph')
  assert.equal(textOf(para.children), '第一行\n第二行')
})

test('嵌套列表：正文保留 ul > li > ul 层级', () => {
  const tree = parseMd('> [!WARNING] 清单\n> - 甲\n>   - 乙\n>   - 丙')
  const quote = calloutOf(tree)
  const body = quote.children.find((c) => c.type === 'list')
  assert.ok(body, '正文应包含列表')
  assert.equal(body.children[0].type, 'listItem')
  const nested = body.children[0].children.filter((c) => c.type === 'list')
  assert.equal(nested.length, 1, 'li 内应嵌套下一级 list')
  assert.equal(nested[0].children.length, 2)
})

test('Markdown 加粗与链接：正文 strong / link 节点保留', () => {
  const tree = parseMd('> [!INFO] 标题\n> 正文含 **加粗** 和 [链接](https://example.com)')
  const quote = calloutOf(tree)
  const bodyPara = quote.children[1]
  assert.equal(bodyPara.type, 'paragraph')
  const strong = bodyPara.children.find((c) => c.type === 'strong')
  assert.ok(strong, '正文加粗保留 strong')
  assert.equal(textOf([strong]), '加粗')
  const link = bodyPara.children.find((c) => c.type === 'link')
  assert.ok(link, '正文链接保留 link')
  assert.equal(link.url, 'https://example.com')
})

test('普通 blockquote 不转换为 callout', () => {
  const tree = parseMd('> 普通引用\n> 第二行')
  const quotes = collect(tree, 'blockquote')
  assert.equal(quotes.length, 1)
  assert.notEqual(quotes[0].data?.hName, 'obw-callout')
})

// ── 三、icon / title / content 三段结构（拆分纯函数）──

test('splitCalloutChildren：head（含 data-callout-head 的元素）与其内容分离，其余进正文', () => {
  const headPara = React.createElement('p', { 'data-callout-head': '1' }, '标题', React.createElement('strong', {}, '加粗'))
  const bodyPara = React.createElement('p', {}, '内容')
  const { head, body } = splitCalloutChildren([headPara, bodyPara])
  assert.equal(head.length, 2, '头部取标题段的行内内容（剥掉外层 p）')
  assert.equal(head[0], '标题')
  assert.equal(head[1].type, 'strong')
  assert.equal(body.length, 1)
  assert.equal(body[0], bodyPara)
})

test('splitCalloutChildren：无头部元素时全部进正文', () => {
  const a = React.createElement('p', {}, '甲')
  const b = React.createElement('p', {}, '乙')
  const { head, body } = splitCalloutChildren([a, b])
  assert.equal(head.length, 0)
  assert.equal(body.length, 2)
})

test('icon/label/class：五类核心类型映射', () => {
  assert.equal(calloutIcon('info'), 'ℹ')
  assert.equal(calloutIcon('tip'), '💡')
  assert.equal(calloutIcon('warning'), '⚠')
  assert.equal(calloutIcon('danger'), '⛔')
  assert.equal(calloutIcon('success'), '✔')
  assert.equal(calloutLabel('warning'), 'WARNING')
  assert.equal(calloutClass('success'), 'success')
  assert.equal(calloutClass('CUSTOM'), 'custom')
})

// ── 四、明暗模式 CSS tokens ──

test('CALLOUT_CSS：五类类型 token（bg/border/title/text）齐备', () => {
  for (const t of ['info', 'tip', 'warning', 'danger', 'success']) {
    for (const slot of ['bg', 'border', 'title', 'text']) {
      assert.ok(CALLOUT_CSS.includes('--callout-' + t + '-' + slot), '缺少 --callout-' + t + '-' + slot)
    }
  }
})

test('CALLOUT_CSS：明色与暗色两套取值并存（修复黑底黑字）', () => {
  // 明色默认（:root）
  assert.match(CALLOUT_CSS, /:root\s*\{[\s\S]*--callout-info-bg:\s*#eef3ff/)
  // 暗色：跟随系统 + 宿主 data-theme
  assert.ok(CALLOUT_CSS.includes('@media (prefers-color-scheme: dark)'), '应支持系统深色')
  assert.ok(CALLOUT_CSS.includes('[data-theme="dark"]'), '应支持宿主 data-theme="dark"')
  assert.match(CALLOUT_CSS, /--callout-info-bg:\s*#131c2e/, '暗色 info 背景应存在（与明色不同）')
  assert.match(CALLOUT_CSS, /--callout-info-text:\s*#d6deea/, '暗色 info 文字应为浅色（不再黑字）')
  // 组件只消费 token，不再有旧的 --co 单色方案
  assert.ok(!CALLOUT_CSS.includes('--co:'), '不应再使用旧 --co 方案')
})

test('CALLOUT_CSS：基础结构消费 token（.obw-callout 使用 --callout-bg/border/title/text）', () => {
  assert.match(CALLOUT_CSS, /\.obw-callout\s*\{[\s\S]*--callout-bg:\s*var\(--callout-info-bg\)/)
  assert.match(CALLOUT_CSS, /\.obw-callout-info\s*\{[\s\S]*--callout-bg:\s*var\(--callout-info-bg\)/)
  assert.match(CALLOUT_CSS, /\.obw-callout-content\s*\{[\s\S]*color:\s*var\(--callout-text\)/)
  assert.match(CALLOUT_CSS, /\.obw-callout-head\s*\{[\s\S]*color:\s*var\(--callout-title\)/)
})
