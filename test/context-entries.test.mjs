/**
 * Gate 5 测试：buildContextEntries 预算/截断/选中文本，多 Vault 同名文件歧义。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { VaultService } from '../lib/vault/service.js'

function makeConfig(initial) {
  let cfg = initial
  return {
    get() { return cfg },
    async update(patch) { cfg = { ...cfg, ...patch } },
    watch() { return () => {} },
    replace() { throw new Error('unused') },
  }
}

function makeService(vaults, extra = {}) {
  const initial = {
    vaults,
    activeVaultId: vaults[0]?.id ?? '',
    writeMode: 'off',
    maxFileBytes: 1024 * 1024,
    maxContextChars: 24000,
    excludeDirs: [],
    excludePatterns: [],
    backupEnabled: true,
    watchEnabled: false,
    maxSearchResults: 50,
    ...extra,
  }
  return new VaultService({ config: makeConfig(initial), approval: { async request() { return 'rejected' } } })
}

test('buildContextEntries: 预算拆分 + 截断标记 + 选中文本条目', async () => {
  const root = mkdtempSync(join(tmpdir(), 'obw-ce-'))
  try {
    writeFileSync(join(root, 'a.md'), '# A\n' + 'x'.repeat(600) + '\n')
    writeFileSync(join(root, 'b.md'), '# B\n' + 'y'.repeat(600) + '\n')
    const service = makeService([{ id: 'v1', name: '库', path: root, root, confirmed: true, allowWrite: false, addedAt: 1 }])
    try {
      // 预算下限 1000：第一篇 605 字符全额放入，第二篇被截断，选中文本被预算挤掉
      const result = await service.buildContextEntries('v1', [
        { path: 'a.md' },
        { path: 'b.md' },
        { path: 'a.md', selectionText: '选中片段 zzz', startLine: 9 },
      ], 500)
      assert.equal(result.ok, true)
      assert.equal(result.budgetChars, 1000, '预算下限 1000')
      const full = result.entries.filter((e) => e.kind === 'full')
      assert.equal(full.length, 2)
      assert.equal(full[0].truncated, false)
      assert.equal(full[1].truncated, true, '被预算截断的条目必须标记')
      assert.ok(result.totalChars <= 1000)
      assert.equal(result.entries.some((e) => e.kind === 'selection'), false, '预算耗尽后选中文本不再塞入')

      // 充足预算：选中文本条目进入，带引用
      const ample = await service.buildContextEntries('v1', [
        { path: 'a.md', selectionText: '选中片段 zzz', startLine: 9 },
      ], 24000)
      assert.equal(ample.ok, true)
      const selection = ample.entries.find((e) => e.kind === 'selection')
      assert.ok(selection)
      assert.equal(selection.content, '选中片段 zzz')
      assert.ok(selection.citation.includes('[vault:库/a.md'))
      assert.equal(selection.startLine, 9)
    } finally {
      service.dispose()
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('多 Vault 同名文件：readNote/context 按 vaultId 区分，绝不只按文件名', async () => {
  const rootA = mkdtempSync(join(tmpdir(), 'obw-mv-a-'))
  const rootB = mkdtempSync(join(tmpdir(), 'obw-mv-b-'))
  try {
    writeFileSync(join(rootA, 'same.md'), '# 同名A\n内容甲甲甲\n')
    writeFileSync(join(rootB, 'same.md'), '# 同名B\n内容乙乙乙\n')
    const service = makeService([
      { id: 'vA', name: '库A', path: rootA, root: rootA, confirmed: true, allowWrite: false, addedAt: 1 },
      { id: 'vB', name: '库B', path: rootB, root: rootB, confirmed: true, allowWrite: false, addedAt: 2 },
    ])
    try {
      const readA = await service.readNote('vA', 'same.md', {})
      const readB = await service.readNote('vB', 'same.md', {})
      assert.equal(readA.ok, true)
      assert.equal(readB.ok, true)
      assert.equal(readA.text, '# 同名A\n内容甲甲甲\n')
      assert.equal(readB.text, '# 同名B\n内容乙乙乙\n')
      assert.notEqual(readA.citation, readB.citation)

      const ctxA = await service.buildContextEntries('vA', [{ path: 'same.md' }], 24000)
      const ctxB = await service.buildContextEntries('vB', [{ path: 'same.md' }], 24000)
      assert.equal(ctxA.entries[0].vaultId, 'vA')
      assert.equal(ctxB.entries[0].vaultId, 'vB')
      assert.notEqual(ctxA.entries[0].citation, ctxB.entries[0].citation)

      // 无 vaultId 的操作必须显式选择 Vault，不能靠文件名猜
      const missing = await service.readNote('v-unknown', 'same.md', {})
      assert.equal(missing.ok, false)
    } finally {
      service.dispose()
    }
  } finally {
    rmSync(rootA, { recursive: true, force: true })
    rmSync(rootB, { recursive: true, force: true })
  }
})
