/**
 * Gate 1D：Markdown v2 渲染管线测试（AST 层，React 无关，可在 Node 直接运行）。
 * 覆盖：解析结果、危险 URL、XSS 形状、嵌套结构、图片/嵌入目标识别、wikilink 解析、
 * Callout、循环 embed、路径逃逸、frontmatter 属性、段落合并。
 * React 输出/图片原位/DOM 安全由浏览器验收（dev-gate1.mjs + 截图）另有专属流程。
 * 运行：node --test test/markdown-v2.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import { visit } from 'unist-util-visit'

import {
  safeUrlTransform,
  parseLinkTarget,
  isPathEscapeAttempt,
  isDangerousUrl,
} from '../lib/client/markdown/sanitize.js'
import { remarkObsidianWikilink, rewriteTextNode } from '../lib/client/markdown/obsidian-wikilink.js'
import { remarkObsidianCallout, normalizeCalloutType } from '../lib/client/markdown/obsidian-callout.js'
import { remarkObsidianEmbed, isImageEmbedTarget, shouldBlockEmbed } from '../lib/client/markdown/obsidian-embed.js'
import { parseFrontmatterProperties, stripFrontmatter } from '../lib/client/markdown/frontmatter.js'

const PLUGINS = [remarkGfm, remarkObsidianWikilink, remarkObsidianCallout, remarkObsidianEmbed]

function parseMd(md) {
  const proc = unified().use(remarkParse).use(remarkGfm).use(remarkObsidianWikilink).use(remarkObsidianCallout).use(remarkObsidianEmbed)
  const tree = proc.parse(md)
  return proc.runSync(tree)
}

function collect(tree, type) {
  const out = []
  visit(tree, type, (n) => out.push(n))
  return out
}

// ── 一、解析结果：段落合并、标题、嵌套列表 ──

test('DOM-close paragraphs are merged into single <p> (not per-line)', () => {
  const tree = parseMd('第一行\n第二行\n第三行\n\n新段落')
  const paras = collect(tree, 'paragraph')
  assert.equal(paras.length, 2, '连续行应合为一个段落，另空行分隔一个新段落')
  const firstText = paras[0].children.map((c) => (c.type === 'text' ? c.value : '')).join('')
  assert.equal(firstText, '第一行\n第二行\n第三行')
})

test('headings preserve level hierarchy', () => {
  const tree = parseMd('# H1\n## H2\n### H3\n')
  const heads = collect(tree, 'heading')
  assert.deepEqual(heads.map((h) => h.depth), [1, 2, 3])
})

test('nested lists keep structure (ul>li>ul>li)', () => {
  const tree = parseMd('- 甲\n  - 乙\n    - 丙\n')
  const lists = collect(tree, 'list')
  // 只有最外层 list 由 parse 直接产出，内层嵌套在 li 之下
  assert.equal(lists.length >= 1, true)
  const rootList = tree.children.find((c) => c.type === 'list')
  const li = rootList.children[0]
  assert.equal(li.type, 'listItem')
  const nested = li.children.filter((c) => c.type === 'list')
  assert.equal(nested.length, 1, 'li 内应嵌套下一级 list')
  assert.equal(nested[0].children[0].type, 'listItem')
})

test('task lists are GFM list items with checkbox', () => {
  const tree = parseMd('- [x] 已完成\n- [ ] 未完成\n')
  const items = collect(tree, 'listItem')
  assert.equal(items.length, 2)
  const first = items[0]
  // GFM 任务列表 checkbox 会在 listItem.children 里表现为 paragraph 内含 checkbox 元素
  const text = items.map((it) => JSON.stringify(it)).join('')
  assert.match(text, /checked/)
})

test('table parses to gfmTable', () => {
  const tree = parseMd('| A | B |\n| - | - |\n| 1 | 2 |\n')
  const tables = collect(tree, 'table')
  assert.equal(tables.length, 1)
})

test('footnote definitions retained by GFM', () => {
  const tree = parseMd('正文[^1]\n\n[^1]: 脚注内容\n')
  // remark-gfm 的 footnoteDefinition 会因反链而在 visit 中重复出现，
  // 因此按根级子节点计数（每个定义只作为一个根节点出现一次）
  const defs = tree.children.filter((c) => c.type === 'footnoteDefinition')
  assert.equal(defs.length, 1)
  assert.ok(defs[0].identifier || defs[0].label)
})

test('code fence carries language metadata', () => {
  const tree = parseMd('```js\nvar x=1\n```\n')
  const codes = collect(tree, 'code')
  assert.equal(codes.length, 1)
  assert.equal(codes[0].lang, 'js')
})

// ── 二、wikilink 解析 ──

test('wikilink: [[target]] becomes link with wikilink: scheme', () => {
  const tree = parseMd('引用 [[证据分析]] 正文')
  const links = collect(tree, 'link')
  const wiki = links.find((l) => l.url.startsWith('wikilink:'))
  assert.ok(wiki, '存在 wikilink 链接')
  assert.equal(wiki.url, 'wikilink:证据分析#')
  assert.equal(wiki.children[0].value, '证据分析')
})

test('wikilink with alias and heading subpath', () => {
  const tree = parseMd('[[证据分析|证据全文]] 与 [[法律/民法典#合同编]]')
  const links = collect(tree, 'link')
  const urls = links.map((l) => l.url)
  assert.ok(urls.includes('wikilink:证据分析#'), '别名目标正确')
  assert.ok(urls.includes('wikilink:法律/民法典#合同编'), 'heading 子路径正确')
  assert.equal(links[0].children[0].value, '证据全文', '别名作为显示文本')
})

test('wikilink self-reference [[#当前笔记标题]]', () => {
  const tree = parseMd('跳转 [[#行内格式]] 章节')
  const links = collect(tree, 'link')
  const self = links.find((l) => l.url === 'wikilink:#行内格式')
  assert.ok(self, '自引用 wikilink 目标为 #子路径')
})

test('inline #tag becomes tag: link', () => {
  const tree = parseMd('正文 #法律 标签')
  const links = collect(tree, 'link')
  const tag = links.find((l) => l.url.startsWith('tag:'))
  assert.ok(tag, '存在 tag 链接')
  assert.equal(tag.url, 'tag:法律')
})

// ── 三、Callout ──

test('callout: note/warning/tip/info/danger recognized', () => {
  for (const t of ['NOTE', 'WARNING', 'TIP', 'INFO', 'DANGER']) {
    const tree = parseMd('> [!TYPE]\n> 内容'.replace('TYPE', t))
    const quotes = collect(tree, 'blockquote')
    assert.equal(quotes.length, 1, t + ' callout 应保留为 blockquote 节点')
    assert.ok(quotes[0].data?.hName === 'obw-callout', t + ' 应标记 obw-callout')
  }
})

test('normalizeCalloutType maps known + falls back lowercase', () => {
  assert.equal(normalizeCalloutType('[!NOTE]'), 'note')
  assert.equal(normalizeCalloutType('[!warning]'), 'warning')
  assert.equal(normalizeCalloutType('[!CUSTOM]'), 'custom')
})

test('plain blockquote NOT converted to callout', () => {
  const tree = parseMd('> 普通引用\n> 第二行')
  const quotes = collect(tree, 'blockquote')
  assert.equal(quotes.length, 1)
  assert.notEqual(quotes[0].data?.hName, 'obw-callout')
})

// ── 四、Embed：图片/笔记/逃逸/循环 ──

test('isImageEmbedTarget by extension', () => {
  assert.equal(isImageEmbedTarget('sample-image.png'), true)
  assert.equal(isImageEmbedTarget('photo.jpg'), true)
  assert.equal(isImageEmbedTarget('note.md'), false)
  assert.equal(isImageEmbedTarget('another-note'), false)
})

test('embed: image standalone becomes image node with embed-image scheme', () => {
  const tree = parseMd('![[sample-image.png|300]]')
  const paras = tree.children.filter((c) => c.type === 'paragraph')
  const imgs = collect(tree, 'image')
  assert.equal(imgs.length, 1)
  assert.equal(imgs[0].url, 'embed-image:sample-image.png')
  assert.equal(imgs[0].data?.hProperties?.width, '300px')
})

test('embed: note standalone becomes obw-embed element', () => {
  const tree = parseMd('![[evidence-note]]')
  const paras = tree.children.filter((c) => c.type === 'paragraph')
  assert.equal(paras.length, 1)
  assert.equal(paras[0].data?.hName, 'obw-embed')
  assert.equal(paras[0].data?.hProperties?.['data-embed-target'], 'evidence-note')
})

test('embed: note with heading subpath carries subpath', () => {
  const tree = parseMd('![[evidence-note#另一个标题]]')
  const para = tree.children[0]
  assert.equal(para.data?.hName, 'obw-embed')
  assert.equal(para.data?.hProperties?.['data-embed-subpath'], '另一个标题')
})

test('embed: path escape is blocked to error element', () => {
  const tree = parseMd('![[../../etc/passwd]]')
  const para = tree.children[0]
  assert.equal(para.data?.hName, 'obw-embed-error', '路径逃逸目标应转为错误元素')
})

test('shouldBlockEmbed: cycle and depth guards', () => {
  assert.equal(shouldBlockEmbed('a', undefined, 0, []), null)
  assert.equal(shouldBlockEmbed('a', undefined, 0, ['a#']), 'cycle')
  assert.equal(shouldBlockEmbed('a', 'h', 0, ['a#h']), 'cycle')
  assert.equal(shouldBlockEmbed('a', undefined, 4, []), 'depth')
  assert.equal(shouldBlockEmbed('z', undefined, 3, []), null)
})

// ── 五、Frontmatter Properties ──

test('frontmatter properties: scalars/list/object', () => {
  const md = '---\ntitle: 测试\ntags: [法律, 证据]\nstatus: confirmed\nnested:\n  a: 1\n  b: 2\n---\n# 正文\n'
  const p = parseFrontmatterProperties(md)
  assert.equal(p.hasFrontmatter, true)
  const title = p.entries.find((e) => e.key === 'title')
  assert.ok(title && title.value.kind === 'scalar' && title.value.value === '测试')
  const tags = p.entries.find((e) => e.key === 'tags')
  assert.ok(tags && tags.value.kind === 'list')
  assert.deepEqual(tags.value.values, ['法律', '证据'])
})

test('stripFrontmatter removes frontmatter block', () => {
  const md = '---\ntitle: 测试\n---\n# 正文\n内容'
  const p = parseFrontmatterProperties(md)
  const body = stripFrontmatter(md, p.toLine)
  assert.ok(!body.startsWith('---'))
  assert.match(body, /^# 正文/)
})

// ── 六、危险 URL 与 XSS 形状 ──

test('safeUrlTransform: blocks dangerous protocols, allows http https mailto', () => {
  assert.equal(safeUrlTransform('javascript:alert(1)'), '')
  assert.equal(safeUrlTransform('vbscript:msgbox'), '')
  assert.equal(safeUrlTransform('data:text/html,<script>'), '')
  assert.equal(safeUrlTransform('file:///etc/passwd'), '')
  assert.equal(safeUrlTransform('https://example.com'), 'https://example.com')
  assert.equal(safeUrlTransform('http://example.com/a?b=1'), 'http://example.com/a?b=1')
  assert.equal(safeUrlTransform('mailto:x@y.z'), 'mailto:x@y.z')
  assert.equal(safeUrlTransform('data:image/png;base64,AAAA'), 'data:image/png;base64,AAAA')
})

test('internal schemes pass through safeUrlTransform for component dispatch', () => {
  assert.equal(safeUrlTransform('wikilink:证据分析#'), 'wikilink:证据分析#')
  assert.equal(safeUrlTransform('tag:法律'), 'tag:法律')
  assert.equal(safeUrlTransform('embed-image:sample.png'), 'embed-image:sample.png')
})

test('isDangerousUrl flags script and file urls', () => {
  assert.equal(isDangerousUrl('javascript:'), true)
  assert.equal(isDangerousUrl('file:///x'), true)
  assert.equal(isDangerousUrl('https://ok.example'), false)
})

test('no unresolved html/script nodes survive ast (raw html disabled)', () => {
  const tree = parseMd('<script>alert(1)</script>\n\n<img src=x onerror=alert(2)>')
  // remark-parse 会把原始 HTML 作为 html/inlineCode 之外的 'html' 节点保留，但渲染层 skipHtml；
  // 此处断言 renderer 不把它们解析成其它可执行结构（没有 link，也没有 image）
  const links = collect(tree, 'link')
  const images = collect(tree, 'image')
  assert.equal(links.length, 0)
  assert.equal(images.length, 0)
})

// ── 七、isPathEscapeAttempt 与 parseLinkTarget ──

test('parseLinkTarget splits path/alias/subpath/block', () => {
  assert.deepEqual(parseLinkTarget('证据分析'), { path: '证据分析', subpath: '', isBlock: false, display: '证据分析' })
  assert.deepEqual(parseLinkTarget('证据分析|全文'), { path: '证据分析', subpath: '', isBlock: false, display: '全文' })
  assert.deepEqual(parseLinkTarget('笔记#标题'), { path: '笔记', subpath: '标题', isBlock: false, display: '标题' })
  assert.deepEqual(parseLinkTarget('笔记#^block'), { path: '笔记', subpath: 'block', isBlock: true, display: 'block' })
  assert.deepEqual(parseLinkTarget('#当前标题|别名'), { path: '', subpath: '当前标题', isBlock: false, display: '别名' })
})

test('isPathEscapeAttempt blocks traversal', () => {
  assert.equal(isPathEscapeAttempt('../x.md'), true)
  assert.equal(isPathEscapeAttempt('../../x'), true)
  assert.equal(isPathEscapeAttempt('/abs/path'), true)
  assert.equal(isPathEscapeAttempt('C:\\evil'), true)
  assert.equal(isPathEscapeAttempt('http://evil/x'), true)
  assert.equal(isPathEscapeAttempt('案件/证据分析.md'), false)
  assert.equal(isPathEscapeAttempt('evidence-note'), false)
})

// ── 八、rewriteTextNode 单元行为 ──

test('rewriteTextNode splits wikilink from surrounding text', () => {
  const out = rewriteTextNode({ type: 'text', value: '前文 [[目标]] 后文' })
  const types = out.map((n) => n.type)
  assert.deepEqual(types.filter((t) => t !== 'text'), ['link'])
  const link = out.find((n) => n.type === 'link')
  assert.equal(link.url, 'wikilink:目标#')
})
