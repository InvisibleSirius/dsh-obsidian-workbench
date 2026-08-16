/**
 * 索引单元测试：SQLite FTS5 后端（CJK 逐字检索）、增量、反链、大纲、标签、最近。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, unlinkSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createIndex, buildFtsQuery, linkTargetCandidates } from '../lib/vault/indexer.js'

function makeVault() {
  const root = mkdtempSync(join(tmpdir(), 'obw-idx-'))
  writeFileSync(join(root, 'a.md'), '# 笔记A\n这是一段关于合同效力的文字。\n引用了 [[b]] 与 [[c#标题|C]].\n标签 #法律\n')
  writeFileSync(join(root, 'b.md'), '# 笔记B\n被引用者。\n')
  mkdirSync(join(root, 'sub'))
  writeFileSync(join(root, 'sub', 'c.md'), '# 笔记C\n## 标题\nsubdir note about contract law.\n')
  return root
}

test('buildFtsQuery: CJK char tokens + latin words', () => {
  assert.equal(buildFtsQuery('合同效力'), '"合" "同" "效" "力"')
  assert.equal(buildFtsQuery('contract law'), '"contract" "law"')
  assert.equal(buildFtsQuery(''), '')
})

test('linkTargetCandidates', () => {
  const c = linkTargetCandidates('sub/c.md')
  assert.ok(c.includes('sub/c.md'))
  assert.ok(c.includes('sub/c'))
  assert.ok(c.includes('c.md'))
  assert.ok(c.includes('c'))
})

test('sqlite index: sync/search/outline/backlinks/tags/recent', async () => {
  const root = makeVault()
  const dbPath = join(root, 'test.db')
  const index = await createIndex(dbPath)
  try {
    assert.equal(index.backend, 'sqlite')
    for (const rel of ['a.md', 'b.md', 'sub/c.md']) {
      await index.syncOne(rel, join(root, rel), 1024 * 1024)
    }
    const stats = index.stats()
    assert.equal(stats.files, 3)
    assert.ok(stats.headings >= 4)
    assert.ok(stats.links >= 2)
    assert.ok(stats.tags >= 1)

    // CJK 全文检索（逐字 AND）
    const hits = index.search('合同效力', 10)
    assert.equal(hits.length, 1)
    assert.equal(hits[0].path, 'a.md')
    assert.ok(hits[0].lines.some((l) => l.text.includes('合同效力')))

    // latin 检索
    const hits2 = index.search('contract', 10)
    assert.equal(hits2.length, 1)
    assert.equal(hits2[0].path, 'sub/c.md')

    // 大纲
    const outline = index.outline('sub/c.md')
    assert.equal(outline.length, 2)
    assert.equal(outline[1].text, '标题')

    // 反链（目标 b 与 c）
    const backlinks = index.backlinks('b.md')
    assert.equal(backlinks.length, 1)
    assert.equal(backlinks[0].path, 'a.md')
    const backlinksC = index.backlinks('sub/c.md')
    assert.ok(backlinksC.some((l) => l.path === 'a.md'))

    // 标签
    const tags = index.allTags()
    assert.ok(tags.some((t) => t.tag === '法律'))

    // 最近
    index.touchRecent('a.md')
    index.touchRecent('a.md')
    assert.equal(index.recent(5)[0].path, 'a.md')

    // 文件元信息
    assert.ok(index.fileMeta('a.md'))
    assert.equal(index.fileMeta('nope.md'), null)

    // 删除
    unlinkSync(join(root, 'b.md'))
    index.remove('b.md')
    assert.equal(index.stats().files, 2)
    assert.equal(index.backlinks('b.md').length, 0)

    // 修改后增量同步
    writeFileSync(join(root, 'a.md'), '# 笔记A2\n新内容 股权回购\n')
    await index.syncOne('a.md', join(root, 'a.md'), 1024 * 1024)
    const hits3 = index.search('股权回购', 10)
    assert.equal(hits3.length, 1)
    assert.equal(hits3[0].path, 'a.md')
  } finally {
    index.close()
    rmSync(root, { recursive: true, force: true })
  }
})

test('search covers path/title/frontmatter tags (Gate 4)', async () => {
  const root = mkdtempSync(join(tmpdir(), 'obw-idx4-'))
  try {
    // 文件名含检索词但正文不含
    writeFileSync(join(root, '证据清单-2026.md'), '# 清单\n只有编号没有关键词。\n')
    // 仅 frontmatter title 与 tags 含检索词（无 H1）
    writeFileSync(join(root, 'n1.md'), '---\ntitle: 回购安排专项\ntags: [股权, 特殊标记词]\n---\n正文没有任何关键信息。\n')
    const index = await createIndex(join(root, 'i.db'))
    try {
      await index.syncOne('证据清单-2026.md', join(root, '证据清单-2026.md'), 1024 * 1024)
      await index.syncOne('n1.md', join(root, 'n1.md'), 1024 * 1024)
      // 路径检索
      const byPath = index.search('证据', 10)
      assert.ok(byPath.some((h) => h.path === '证据清单-2026.md'))
      // frontmatter title 检索
      const byTitle = index.search('回购安排', 10)
      assert.ok(byTitle.some((h) => h.path === 'n1.md'))
      // frontmatter tag 检索
      const byTag = index.search('特殊标记词', 10)
      assert.ok(byTag.some((h) => h.path === 'n1.md'))
    } finally {
      index.close()
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('rename: 旧路径移除后新路径可检索', async () => {
  const root = mkdtempSync(join(tmpdir(), 'obw-idx5-'))
  try {
    writeFileSync(join(root, '旧名.md'), '# 旧标题\n独特词 甲\n')
    const index = await createIndex(join(root, 'i.db'))
    try {
      await index.syncOne('旧名.md', join(root, '旧名.md'), 1024 * 1024)
      renameSync(join(root, '旧名.md'), join(root, '新名.md'))
      index.remove('旧名.md')
      await index.syncOne('新名.md', join(root, '新名.md'), 1024 * 1024)
      const hits = index.search('独特词', 10)
      assert.equal(hits.length, 1)
      assert.equal(hits[0].path, '新名.md')
      assert.equal(index.fileMeta('旧名.md'), null)
    } finally {
      index.close()
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('search result cap: too many hits limited', async () => {
  const root = makeVault()
  const dbPath = join(root, 'test.db')
  const index = await createIndex(dbPath)
  try {
    for (let i = 0; i < 30; i += 1) {
      const rel = 'n' + i + '.md'
      writeFileSync(join(root, rel), '# N' + i + '\n共同关键词 出现\n')
      await index.syncOne(rel, join(root, rel), 1024 * 1024)
    }
    const hits = index.search('共同关键词', 5)
    assert.equal(hits.length, 5)
  } finally {
    index.close()
    rmSync(root, { recursive: true, force: true })
  }
})
