/**
 * Gate 4 集成测试：VaultService.rebuild 的新增/修改/删除/重命名检测，
 * 以及 watchEnabled 时 fs.watch 驱动的自动增量同步。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, renameSync, unlinkSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { VaultService } from '../lib/vault/service.js'

function makeConfig(initial, watchEnabled) {
  let cfg = { watchEnabled, ...initial }
  return {
    get() { return cfg },
    async update(patch) { cfg = { ...cfg, ...patch } },
    watch() { return () => {} },
    replace() { throw new Error('unused') },
  }
}

function fakeApproval() {
  return { async request() { return 'rejected' } }
}

function makeService(root, watchEnabled = false) {
  const initial = {
    vaults: [{ id: 'v1', name: '库', path: root, root, confirmed: true, allowWrite: false, addedAt: 1 }],
    activeVaultId: 'v1',
    writeMode: 'off',
    maxFileBytes: 1024 * 1024,
    maxContextChars: 24000,
    excludeDirs: [],
    excludePatterns: [],
    backupEnabled: true,
    watchEnabled,
    maxSearchResults: 50,
  }
  return new VaultService({ config: makeConfig(initial, watchEnabled), approval: fakeApproval() })
}

test('rebuild: 新增/修改/删除/重命名全部进入索引', async () => {
  const root = mkdtempSync(join(tmpdir(), 'obw-svcidx-'))
  const service = makeService(root)
  try {
    writeFileSync(join(root, 'a.md'), '# A\n关键词 甲\n')
    writeFileSync(join(root, 'b.md'), '# B\n关键词 乙\n')
    const first = await service.rebuild('v1')
    assert.equal(first.ok, true)
    assert.equal(first.files, 2)

    // 修改
    writeFileSync(join(root, 'a.md'), '# A2\n关键词 甲改\n')
    await service.rebuild('v1')
    const modified = await service.search('v1', '甲改', 10)
    assert.equal(modified.ok, true)
    assert.ok(modified.hits.some((h) => h.path === 'a.md'))

    // 删除
    unlinkSync(join(root, 'b.md'))
    const afterDelete = await service.rebuild('v1')
    assert.equal(afterDelete.ok, true)
    assert.equal(afterDelete.files, 1)
    assert.equal(service.indexStatus('v1').files, 1)

    // 重命名（旧路径删除 + 新路径新增）
    renameSync(join(root, 'a.md'), join(root, 'c.md'))
    const afterRename = await service.rebuild('v1')
    assert.equal(afterRename.ok, true)
    assert.equal(afterRename.files, 1)
    const hits = await service.search('v1', '甲改', 10)
    assert.equal(hits.ok, true)
    assert.equal(hits.hits.length, 1)
    assert.equal(hits.hits[0].path, 'c.md')
  } finally {
    service.dispose()
    rmSync(root, { recursive: true, force: true })
  }
})

test('watchEnabled: 新文件在监听下自动入索引', async () => {
  const root = mkdtempSync(join(tmpdir(), 'obw-svcwatch-'))
  const service = makeService(root, true)
  try {
    writeFileSync(join(root, 'a.md'), '# A\n监听前\n')
    await service.rebuild('v1')
    // 触发 watcher（debounce 500ms + 同步），轮询等待入索引。
    // macOS fsevents 在高负载下可能丢一次事件，写两次提高确定性；宽限 12s。
    writeFileSync(join(root, 'b.md'), '# B\n监听后新词 监词\n')
    await new Promise((r) => setTimeout(r, 800))
    writeFileSync(join(root, 'b.md'), '# B\n监听后新词 监词 再触发\n')
    const deadline = Date.now() + 12000
    let found = false
    while (Date.now() < deadline) {
      const hits = await service.search('v1', '监词', 10)
      if (hits.ok && hits.hits.some((h) => h.path === 'b.md')) { found = true; break }
      await new Promise((r) => setTimeout(r, 250))
    }
    assert.equal(found, true, 'watcher 应在 12s 内完成新文件增量索引')
  } finally {
    service.dispose()
    rmSync(root, { recursive: true, force: true })
  }
})
