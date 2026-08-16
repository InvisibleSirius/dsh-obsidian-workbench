/**
 * 受控写入与 VaultService 安全集成测试：
 * 默认只读拒绝、审批 fail-closed、冲突检测、原子写、路径越界、未授权 Vault。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, symlinkSync, rmSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createNote, appendNote, updateNote, buildDiffPreview } from '../lib/vault/write.js'
import { VaultService } from '../lib/vault/service.js'

function makeConfig(initial) {
  let cfg = initial
  return {
    get() { return cfg },
    async update(patch) { cfg = { ...cfg, ...patch }; },
    watch() { return () => {} },
    replace() { throw new Error('unused') },
  }
}

function fakeApproval(outcome) {
  return {
    async request(req) {
      fakeApproval.last = req
      return outcome
    },
  }
}

function writeCtx(root, overrides) {
  return {
    root,
    vaultName: '测试库',
    writeMode: 'off',
    allowWrite: false,
    backupEnabled: true,
    maxFileBytes: 1024 * 1024,
    approval: fakeApproval('allowed-once'),
    oplogPath: join(root, '.oplog.jsonl'),
    exec: { agent: { id: 'agent-1' }, callId: 'call-1' },
    onChanged: () => {},
    ...overrides,
  }
}

test('writeMode off: create/append/update all refused', async () => {
  const root = mkdtempSync(join(tmpdir(), 'obw-wr-'))
  try {
    const ctx = writeCtx(root)
    const created = await createNote(ctx, 'new.md', 'hello')
    assert.equal(created.ok, false)
    assert.equal(created.code, 'write_disabled')
    assert.equal(existsSync(join(root, 'new.md')), false)
    const appended = await appendNote(ctx, 'new.md', 'x')
    assert.equal(appended.code, 'write_disabled')
    const updated = await updateNote(ctx, 'new.md', 'a', 'b')
    assert.equal(updated.code, 'write_disabled')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('approval denied: fail closed, no write', async () => {
  const root = mkdtempSync(join(tmpdir(), 'obw-wr2-'))
  try {
    const ctx = writeCtx(root, { writeMode: 'ask', allowWrite: true, approval: fakeApproval('rejected') })
    const result = await createNote(ctx, 'new.md', 'hello')
    assert.equal(result.ok, false)
    assert.equal(result.code, 'approval_denied')
    assert.equal(existsSync(join(root, 'new.md')), false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('create with approval: atomic write + conflict refusal', async () => {
  const root = mkdtempSync(join(tmpdir(), 'obw-wr3-'))
  try {
    const ctx = writeCtx(root, { writeMode: 'ask', allowWrite: true })
    const created = await createNote(ctx, '新建/笔记.md', '# 标题\n内容')
    assert.equal(created.ok, true)
    assert.equal(readFileSync(join(root, '新建/笔记.md'), 'utf8'), '# 标题\n内容')
    assert.equal(existsSync(join(root, '新建/笔记.md.tmp-')), false)
    const dup = await createNote(ctx, '新建/笔记.md', '覆盖尝试')
    assert.equal(dup.ok, false)
    assert.equal(dup.code, 'conflict')
    assert.equal(readFileSync(join(root, '新建/笔记.md'), 'utf8'), '# 标题\n内容')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('append: conflict detection cancels when file changed during approval', async () => {
  const root = mkdtempSync(join(tmpdir(), 'obw-wr4-'))
  try {
    writeFileSync(join(root, 'note.md'), '原始内容\n')
    let mutation
    const ctx = writeCtx(root, {
      writeMode: 'ask',
      allowWrite: true,
      approval: {
        async request(req) {
          // 审批期间外部修改文件（模拟冲突）
          writeFileSync(join(root, 'note.md'), '被外部修改\n')
          return 'allowed-once'
        },
      },
    })
    const result = await appendNote(ctx, 'note.md', '追加行')
    assert.equal(result.ok, false)
    assert.equal(result.code, 'conflict')
    assert.equal(readFileSync(join(root, 'note.md'), 'utf8'), '被外部修改\n')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('update: unique match enforced; backup written', async () => {
  const root = mkdtempSync(join(tmpdir(), 'obw-wr5-'))
  try {
    writeFileSync(join(root, 'note.md'), '甲\n乙\n甲\n')
    const ctx = writeCtx(root, { writeMode: 'ask', allowWrite: true })
    const ambiguous = await updateNote(ctx, 'note.md', '甲', '丙')
    assert.equal(ambiguous.ok, false)
    assert.equal(ambiguous.code, 'ambiguous_match')
    const ok = await updateNote(ctx, 'note.md', '乙', '丁')
    assert.equal(ok.ok, true)
    assert.equal(readFileSync(join(root, 'note.md'), 'utf8'), '甲\n丁\n甲\n')
    // 备份文件存在
    const files = readdirSync(root)
    assert.ok(files.some((f) => f.includes('note.md.dshbak-')))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('setWriteMode: 只授权指定 Vault，writeMode 独立于 allowWrite', async () => {
  const root = mkdtempSync(join(tmpdir(), 'obw-wm-'))
  try {
    const initial = {
      vaults: [
        { id: 'v1', name: '库一', path: root, root, confirmed: true, allowWrite: false, addedAt: 1 },
        { id: 'v2', name: '库二', path: root, root, confirmed: true, allowWrite: false, addedAt: 2 },
      ],
      activeVaultId: 'v1', writeMode: 'off', maxFileBytes: 1048576,
      maxContextChars: 24000, excludeDirs: [], excludePatterns: [], backupEnabled: true, watchEnabled: false, maxSearchResults: 50,
    }
    const service = new VaultService({ config: makeConfig(initial), approval: fakeApproval('rejected') })
    try {
      const result = await service.setWriteMode('v1', true, 'ask')
      assert.equal(result.ok, true)
      assert.equal(service.config().writeMode, 'ask')
      assert.equal(service.vaultById('v1').allowWrite, true)
      assert.equal(service.vaultById('v2').allowWrite, false, '其他 Vault 不被连带授权')
    } finally {
      service.dispose()
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('oplog: 每次写入操作都记录结果（含拒绝）', async () => {
  const root = mkdtempSync(join(tmpdir(), 'obw-op-'))
  try {
    const oplogPath = join(root, 'ops.jsonl')
    const ctx = writeCtx(root, { writeMode: 'off', allowWrite: true, oplogPath })
    await createNote(ctx, 'x.md', 'x') // write_disabled
    assert.ok(existsSync(oplogPath), '拒绝也应记录到 oplog')
    const line = readFileSync(oplogPath, 'utf8').trim().split('\n')[0]
    assert.ok(line.includes('write_disabled'))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('backup: 更新前的备份内容等于旧文件内容', async () => {
  const root = mkdtempSync(join(tmpdir(), 'obw-bk-'))
  try {
    writeFileSync(join(root, 'note.md'), '甲\n乙\n')
    const ctx = writeCtx(root, { writeMode: 'ask', allowWrite: true })
    const result = await updateNote(ctx, 'note.md', '乙', '丙')
    assert.equal(result.ok, true)
    assert.ok(result.backupPath)
    assert.equal(readFileSync(result.backupPath, 'utf8'), '甲\n乙\n')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('buildDiffPreview shows -/+ lines', () => {
  const preview = buildDiffPreview('旧行', '新行')
  assert.ok(preview.includes('- 旧行'))
  assert.ok(preview.includes('+ 新行'))
})

test('VaultService: unauthorized vaults refused, path escapes blocked', async () => {
  const root = mkdtempSync(join(tmpdir(), 'obw-svc-'))
  try {
    writeFileSync(join(root, 'note.md'), '# 标题\n正文')
    const outside = mkdtempSync(join(tmpdir(), 'obw-out3-'))
    writeFileSync(join(outside, 'secret.md'), 'secret')
    symlinkSync(outside, join(root, 'link-out'))

    const initial = {
      vaults: [{ id: 'v1', name: '库', path: root, root, confirmed: true, allowWrite: false, addedAt: 1 }],
      activeVaultId: 'v1',
      writeMode: 'off',
      maxFileBytes: 1024 * 1024,
      maxContextChars: 24000,
      excludeDirs: [],
      excludePatterns: [],
      backupEnabled: true,
      watchEnabled: false,
      maxSearchResults: 50,
    }
    const service = new VaultService({ config: makeConfig(initial), approval: fakeApproval('rejected') })
    try {
      // 未授权 Vault 读取拒绝
      const noVault = await service.readNote('v-unknown', 'note.md', {})
      assert.equal(noVault.ok, false)
      // 正常读取
      const read = await service.readNote('v1', 'note.md', {})
      assert.equal(read.ok, true)
      assert.equal(read.text, '# 标题\n正文')
      // ../ 逃逸
      const esc = await service.readNote('v1', '../outside/secret.md', {})
      assert.equal(esc.ok, false)
      assert.equal(esc.code, 'outside_vault')
      // 符号链接逃逸
      const link = await service.readNote('v1', 'link-out/secret.md', {})
      assert.equal(link.ok, false)
      assert.equal(link.code, 'symlink_escape')
      // 不存在 vs 读取失败区分
      const missing = await service.readNote('v1', 'nope.md', {})
      assert.equal(missing.ok, false)
      assert.equal(missing.code, 'not_found')
      // 写入（默认只读）
      const write = await service.write('v1', 'create', { path: 'x.md', content: 'x' }, { agent: { id: 'a' } })
      assert.equal(write.ok, false)
      assert.equal(write.code, 'write_disabled')
    } finally {
      service.dispose()
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('VaultService: addVault requires user confirmation', async () => {
  const root = mkdtempSync(join(tmpdir(), 'obw-svc2-'))
  try {
    const initial = {
      vaults: [], activeVaultId: '', writeMode: 'off', maxFileBytes: 1048576,
      maxContextChars: 24000, excludeDirs: [], excludePatterns: [], backupEnabled: true, watchEnabled: false, maxSearchResults: 50,
    }
    const service = new VaultService({ config: makeConfig(initial), approval: fakeApproval('rejected') })
    try {
      const unconfirmed = await service.addVault(root, '库', false)
      assert.equal(unconfirmed.ok, false)
      assert.equal(unconfirmed.code, 'unconfirmed')
      const confirmed = await service.addVault(root, '库', true)
      assert.equal(confirmed.ok, true)
      assert.equal(confirmed.vault.allowWrite, false)
      const dup = await service.addVault(root, '库', true)
      assert.equal(dup.code, 'exists')
    } finally {
      service.dispose()
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
