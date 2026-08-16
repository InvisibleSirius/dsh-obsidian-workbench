/**
 * markdown 解析、引用格式、安全渲染单元测试。
 * 运行：node --test test/
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseMarkdown, findHeadingLine, headingSection, sliceLines } from '../lib/vault/markdown.js'
import { buildCitation, extractCitations, parseCitationInner } from '../lib/shared/citations.js'
import { renderMarkdownLines, renderInline, mdTreeToText, serializeTree } from '../lib/shared/mdrender.js'

const BT = String.fromCharCode(96)

test('parseMarkdown: frontmatter + tags', () => {
  const md = '---\ntitle: 测试笔记\ntags: [法律, 证据]\n---\n# 标题一\n正文 #标签A\n'
  const parsed = parseMarkdown(md)
  assert.equal(parsed.hasFrontmatter, true)
  assert.deepEqual(parsed.frontmatter.title, ['测试笔记'])
  assert.ok(parsed.tags.includes('法律'))
  assert.ok(parsed.tags.includes('证据'))
  assert.ok(parsed.tags.includes('标签A'))
})

test('parseMarkdown: headings with anchors and levels', () => {
  const md = '# 一级标题\n## 二级 标题\n正文\n### 三级\n'
  const parsed = parseMarkdown(md)
  assert.equal(parsed.headings.length, 3)
  assert.equal(parsed.headings[0].level, 1)
  assert.equal(parsed.headings[0].line, 1)
  assert.equal(parsed.headings[1].anchor, '二级-标题')
})

test('parseMarkdown: wikilinks and md links with heading', () => {
  const md = '见 [[证据分析#争议焦点|焦点]] 与 [法条](法律法规/民法典.md)\n'
  const parsed = parseMarkdown(md)
  assert.equal(parsed.links.length, 2)
  assert.equal(parsed.links[0].kind, 'wikilink')
  assert.equal(parsed.links[0].target, '证据分析')
  assert.equal(parsed.links[0].heading, '争议焦点')
  assert.equal(parsed.links[0].display, '焦点')
  assert.equal(parsed.links[1].kind, 'mdlink')
  assert.equal(parsed.links[1].target, '法律法规/民法典.md')
})

test('parseMarkdown: tags inside code fences are ignored', () => {
  const md = BT + BT + BT + '\n#not-a-tag\n' + BT + BT + BT + '\n#real-tag\n'
  const parsed = parseMarkdown(md)
  assert.ok(parsed.tags.includes('real-tag'))
  assert.ok(!parsed.tags.includes('not-a-tag'))
})

test('headingSection and sliceLines', () => {
  const md = '# A\none\n## B\ntwo\n## C\nthree\n# D\n'
  const parsed = parseMarkdown(md)
  const sec = headingSection(parsed, 'B')
  assert.deepEqual(sec, { startLine: 3, endLine: 4 })
  const sliced = sliceLines(parsed.lines, sec.startLine, sec.endLine, 1000)
  assert.equal(sliced.truncated, false)
  assert.ok(sliced.text.includes('two'))
  const trunc = sliceLines(parsed.lines, 1, 7, 5)
  assert.equal(trunc.truncated, true)
  assert.equal(trunc.sentChars, 5)
  assert.equal(findHeadingLine(parsed, 'C'), 5)
  assert.equal(findHeadingLine(parsed, '不存在'), null)
})

test('citations: build and parse round trip', () => {
  const raw = buildCitation({ vaultName: '案件资料', relPath: '张某案/证据分析.md', heading: '争议焦点', startLine: 42, endLine: 58 })
  assert.equal(raw, '[vault:案件资料/张某案/证据分析.md#争议焦点:L42-L58]')
  const parsed = parseCitationInner('案件资料/张某案/证据分析.md#争议焦点:L42-L58')
  assert.equal(parsed.vaultName, '案件资料')
  assert.equal(parsed.relPath, '张某案/证据分析.md')
  assert.equal(parsed.heading, '争议焦点')
  assert.equal(parsed.startLine, 42)
  assert.equal(parsed.endLine, 58)
  const single = parseCitationInner('vault/a.md:L7')
  assert.equal(single.startLine, 7)
  assert.equal(single.endLine, 7)
  assert.equal(parseCitationInner(''), null)
  assert.equal(parseCitationInner('novaultpart'), null)
})

test('extractCitations from model prose', () => {
  const text = '依据 [vault:案件/证据.md#焦点:L1-L2] 与 [vault:案件/法条.md] 得出。重复 [vault:案件/法条.md]'
  const found = extractCitations(text)
  assert.equal(found.length, 2)
  assert.equal(found[0].vaultName, '案件')
  assert.equal(found[1].relPath, '法条.md')
})

test('mdrender: malicious HTML stays inert text', () => {
  const nodes = renderMarkdownLines(['<script>alert(1)</script>', '<img src=x onerror=alert(1)>'])
  const json = serializeTree(nodes)
  assert.ok(json.includes('alert(1)'))
  const pNodes = nodes.filter((n) => n.t === 'el' && n.tag === 'p')
  assert.ok(pNodes.length > 0)
  for (const p of pNodes) {
    const kids = JSON.stringify(p.children)
    assert.ok(kids.includes('script') || kids.includes('img'))
    assert.ok(!kids.includes('"tag":"script"'))
    assert.ok(!kids.includes('"tag":"img"'))
  }
})

test('mdrender: wikilink / table / code fence / blockquote', () => {
  const fence = [BT + BT + BT + 'js', 'const x = 1', BT + BT + BT]
  const nodes = renderMarkdownLines(['[[目标#段|跳转]]', '', '| a | b |', '|---|---|', '| 1 | 2 |', '', '> 引用', '', ...fence])
  const json = serializeTree(nodes)
  assert.ok(json.includes('data-wikilink'))
  assert.ok(json.includes('"tag":"table"'))
  assert.ok(json.includes('"tag":"blockquote"'))
  assert.ok(json.includes('"tag":"pre"'))
  assert.ok(json.includes('const x = 1'))
})

test('mdrender: inline bold/italic/code/tag', () => {
  const nodes = renderInline('这是**重点**和*斜体*以及#标签A')
  const json = serializeTree(nodes)
  assert.ok(json.includes('"tag":"strong"'))
  assert.ok(json.includes('"tag":"em"'))
  assert.ok(json.includes('data-tag'))
  assert.equal(mdTreeToText(nodes), '这是重点和斜体以及#标签A')
})

test('mdrender: frontmatter box rendered by default, hidden by option', () => {
  const lines = ['---', 'title: X', '---', '正文']
  assert.ok(serializeTree(renderMarkdownLines(lines)).includes('obw-frontmatter'))
  assert.ok(!serializeTree(renderMarkdownLines(lines, { showFrontmatter: false })).includes('obw-frontmatter'))
})
