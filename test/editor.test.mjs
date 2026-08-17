/**
 * Phase 2 编辑器后端测试：
 * readNoteRaw（contentHash/mtime/EOL）、fileState、validateVault、
 * saveNote（默认只读拒绝 / hash 冲突拒绝 / 成功原子写+备份+索引更新）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, rmSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { VaultService } from '../lib/vault/service.js'

function makeConfig(initial, extra = {}) {
  let cfg = { ...initial, ...extra }
  return {
    get() { return cfg },
    async update(patch) { cfg = { ...cfg, ...patch } },
    watch() { return () => {} },
    replace() { throw new Error('unused') },
  }
}

function makeService(root, opts = {}) {
  const initial = {
    vaults: [{ id: 'v1', name: '库', path: root, root, confirmed: true, allowWrite: opts.allowWrite ?? false, addedAt: 1 }],
    activeVaultId: 'v1',
    writeMode: opts.writeMode ?? 'off',
    maxFileBytes: 1024 * 1024,
    maxContextChars: 24000,
    excludeDirs: [],
    excludePatterns: [],
    backupEnabled: opts.backupEnabled ?? true,
    watchEnabled: false,
    maxSearchResults: 50,
  }
  return new VaultService({ config: makeConfig(initial), approval: { async request() { return 'rejected' } } })
}

test('readNoteRaw: content/contentHash/mtime/eol/crlf 保留', async () => {
  const root = mkdtempSync(join(tmpdir(), 'obw-ed-'))
  try {
    writeFileSync(join(root, 'n.md'), '---\r\ntitle: T\r\n---\r\n# H\r\nbody\r\n')
    const service = makeService(root)
    try {
      const r = await service.readNoteRaw('v1', 'n.md')
      assert.equal(r.ok, true)
      assert.equal(r.eol, 'crlf')
      assert.ok(r.content.includes('\r\n'), '原始换行必须保留')
      assert.equal(r.title, 'H')
      assert.ok(r.contentHash)
      assert.ok(r.mtime > 0)
      // 相同内容 hash 稳定
      const r2 = await service.readNoteRaw('v1', 'n.md')
      assert.equal(r.contentHash, r2.contentHash)
    } finally {
      service.dispose()
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('fileState: 外部修改后 hash/mtime 变化', async () => {
  const root = mkdtempSync(join(tmpdir(), 'obw-fs-'))
  try {
    writeFileSync(join(root, 'n.md'), 'A\n')
    const service = makeService(root)
    try {
      const s1 = await service.fileState('v1', 'n.md')
      assert.equal(s1.ok, true)
      await new Promise((r) => setTimeout(r, 30))
      writeFileSync(join(root, 'n.md'), 'B\n')
      const s2 = await service.fileState('v1', 'n.md')
      assert.equal(s2.ok, true)
      assert.notEqual(s1.contentHash, s2.contentHash)
    } finally {
      service.dispose()
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('validateVault: 目录/文件数/非目录错误', async () => {
  const root = mkdtempSync(join(tmpdir(), 'obw-vv-'))
  try {
    writeFileSync(join(root, 'a.md'), 'x')
    writeFileSync(join(root, 'b.txt'), 'y')
    const service = makeService(root)
    try {
      const r = await service.validateVault(root)
      assert.equal(r.ok, true)
      assert.equal(r.fileCount, 1, '只统计 Markdown')
      assert.equal(r.hasObsidian, false)
      const bad = await service.validateVault(join(root, 'a.md'))
      assert.equal(bad.ok, false)
      assert.equal(bad.code, 'not_found')
    } finally {
      service.dispose()
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('saveNote: 只读模式拒绝（不读文件）', async () => {
  const root = mkdtempSync(join(tmpdir(), 'obw-sv1-'))
  try {
    writeFileSync(join(root, 'n.md'), 'A\n')
    const service = makeService(root, { writeMode: 'off' })
    try {
      const r = await service.saveNote({ vaultId: 'v1', path: 'n.md', content: 'B', expectedHash: 'x' })
      assert.equal(r.ok, false)
      assert.equal(r.code, 'write_disabled')
      assert.equal(readFileSync(join(root, 'n.md'), 'utf8'), 'A\n')
    } finally {
      service.dispose()
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('saveNote: expectedHash 冲突 → 拒绝并返回当前内容（不覆盖）', async () => {
  const root = mkdtempSync(join(tmpdir(), 'obw-sv2-'))
  try {
    writeFileSync(join(root, 'n.md'), '原始\n')
    const service = makeService(root, { writeMode: 'ask', allowWrite: true })
    try {
      const r = await service.saveNote({ vaultId: 'v1', path: 'n.md', content: '覆盖', expectedHash: 'wrong-hash' })
      assert.equal(r.ok, false)
      assert.equal(r.code, 'conflict')
      assert.equal(r.currentContent, '原始\n')
      assert.equal(readFileSync(join(root, 'n.md'), 'utf8'), '原始\n', '冲突时文件原样')
    } finally {
      service.dispose()
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('saveNote: 成功路径（原子写+备份+新 hash+oplog）', async () => {
  const root = mkdtempSync(join(tmpdir(), 'obw-sv3-'))
  try {
    writeFileSync(join(root, 'n.md'), '# 旧\n')
    const service = makeService(root, { writeMode: 'ask', allowWrite: true })
    try {
      const loaded = await service.readNoteRaw('v1', 'n.md')
      assert.equal(loaded.ok, true)
      const r = await service.saveNote({ vaultId: 'v1', path: 'n.md', content: '# 新\n', expectedHash: loaded.contentHash })
      assert.equal(r.ok, true)
      assert.equal(readFileSync(join(root, 'n.md'), 'utf8'), '# 新\n')
      assert.ok(r.backupPath, '默认开启备份')
      assert.equal(readFileSync(r.backupPath, 'utf8'), '# 旧\n')
      assert.ok(r.contentHash && r.contentHash !== loaded.contentHash)
      // 保存后再次读取 hash 一致
      const after = await service.readNoteRaw('v1', 'n.md')
      assert.equal(after.contentHash, r.contentHash)
    } finally {
      service.dispose()
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('saveNote: 符号链接逃逸拒绝', async () => {
  const root = mkdtempSync(join(tmpdir(), 'obw-sv4-'))
  const outside = mkdtempSync(join(tmpdir(), 'obw-sv4-out-'))
  try {
    writeFileSync(join(outside, 'secret.md'), 'secret')
    const { symlinkSync } = await import('node:fs')
    symlinkSync(outside, join(root, 'link-out'))
    const service = makeService(root, { writeMode: 'ask', allowWrite: true })
    try {
      const r = await service.saveNote({ vaultId: 'v1', path: 'link-out/secret.md', content: 'x', expectedHash: 'h' })
      assert.equal(r.ok, false)
      assert.equal(r.code, 'symlink_escape')
    } finally {
      service.dispose()
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
    rmSync(outside, { recursive: true, force: true })
  }
})
