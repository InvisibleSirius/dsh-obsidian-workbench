/**
 * Phase 3 建议流程测试：只建建议不写盘、接受二次 hash 校验、
 * 唯一匹配、冲突拒绝、撤销一次、拒绝。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { VaultService } from '../lib/vault/service.js'
import { sha256 } from '../lib/vault/write.js'

function makeService(root, opts = {}) {
  let cfg = {
    vaults: [{ id: 'v1', name: '库', path: root, root, confirmed: true, allowWrite: opts.allowWrite ?? true, addedAt: 1 }],
    activeVaultId: 'v1',
    writeMode: opts.writeMode ?? 'ask',
    maxFileBytes: 1024 * 1024,
    maxContextChars: 24000,
    excludeDirs: [],
    excludePatterns: [],
    backupEnabled: true,
    watchEnabled: false,
    maxSearchResults: 50,
  }
  return new VaultService({
    config: {
      get() { return cfg },
      async update(patch) { cfg = { ...cfg, ...patch } },
      watch() { return () => {} },
      replace() { throw new Error('unused') },
    },
    approval: { async request() { return 'rejected' } },
  })
}

test('createProposal: 只建建议，磁盘不变', async () => {
  const root = mkdtempSync(join(tmpdir(), 'obw-pp1-'))
  try {
    writeFileSync(join(root, 'n.md'), '# T\n正文甲\n')
    const service = makeService(root)
    try {
      const before = readFileSync(join(root, 'n.md'), 'utf8')
      const r = service.createProposal({
        sessionId: 's1', vaultId: 'v1', path: 'n.md',
        oldText: '正文甲', newText: '正文乙', reason: '改写', expectedHash: 'h1',
      })
      assert.equal(r.ok, true)
      assert.equal(r.proposal.status, 'pending')
      assert.equal(readFileSync(join(root, 'n.md'), 'utf8'), before, '创建建议绝不写盘')
      const list = service.listProposals('s1')
      assert.equal(list.length, 1)
    } finally {
      service.dispose()
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('acceptProposal: 二次 hash 校验 → 冲突拒绝（不覆盖）', async () => {
  const root = mkdtempSync(join(tmpdir(), 'obw-pp2-'))
  try {
    writeFileSync(join(root, 'n.md'), '旧内容\n')
    const service = makeService(root)
    try {
      const r = service.createProposal({
        sessionId: 's1', vaultId: 'v1', path: 'n.md',
        oldText: '旧内容', newText: '新内容', reason: '改写', expectedHash: 'stale-hash',
      })
      assert.equal(r.ok, true)
      const acc = await service.acceptProposal(r.proposal.proposalId)
      assert.equal(acc.ok, false)
      assert.equal(acc.code, 'conflict')
      assert.equal(readFileSync(join(root, 'n.md'), 'utf8'), '旧内容\n')
    } finally {
      service.dispose()
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('acceptProposal: 唯一匹配替换 + 备份 + undo 一次恢复', async () => {
  const root = mkdtempSync(join(tmpdir(), 'obw-pp3-'))
  try {
    writeFileSync(join(root, 'n.md'), '# T\n段落甲。\n')
    const service = makeService(root)
    try {
      const hash = sha256(readFileSync(join(root, 'n.md'), 'utf8'))
      const r = service.createProposal({
        sessionId: 's1', vaultId: 'v1', path: 'n.md',
        oldText: '段落甲。', newText: '段落乙（AI 改写）。', reason: '改写', expectedHash: hash,
      })
      assert.equal(r.ok, true)
      const acc = await service.acceptProposal(r.proposal.proposalId)
      assert.equal(acc.ok, true)
      assert.equal(readFileSync(join(root, 'n.md'), 'utf8'), '# T\n段落乙（AI 改写）。\n')
      assert.ok(acc.backupPath)
      assert.equal(service.undoState('s1').available, true)
      // 撤销
      const undo = await service.undoLastAiEdit('s1')
      assert.equal(undo.ok, true)
      assert.equal(readFileSync(join(root, 'n.md'), 'utf8'), '# T\n段落甲。\n')
      assert.equal(service.undoState('s1').available, false)
      // 第二次撤销 → not_found
      const again = await service.undoLastAiEdit('s1')
      assert.equal(again.ok, false)
      assert.equal(again.code, 'not_found')
    } finally {
      service.dispose()
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('acceptProposal: 原文不唯一 → ambiguous_match', async () => {
  const root = mkdtempSync(join(tmpdir(), 'obw-pp4-'))
  try {
    writeFileSync(join(root, 'n.md'), '甲\n甲\n')
    const service = makeService(root)
    try {
      const hash = sha256(readFileSync(join(root, 'n.md'), 'utf8'))
      const r = service.createProposal({
        sessionId: 's1', vaultId: 'v1', path: 'n.md',
        oldText: '甲', newText: '乙', reason: '改写', expectedHash: hash,
      })
      const acc = await service.acceptProposal(r.proposal.proposalId)
      assert.equal(acc.ok, false)
      assert.equal(acc.code, 'ambiguous_match')
    } finally {
      service.dispose()
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('rejectProposal: 拒绝后不再列出', async () => {
  const root = mkdtempSync(join(tmpdir(), 'obw-pp5-'))
  try {
    writeFileSync(join(root, 'n.md'), 'x\n')
    const service = makeService(root)
    try {
      const r = service.createProposal({
        sessionId: 's1', vaultId: 'v1', path: 'n.md',
        oldText: 'x', newText: 'y', reason: '改写', expectedHash: 'h',
      })
      const rej = service.rejectProposal(r.proposal.proposalId)
      assert.equal(rej.ok, true)
      assert.equal(service.listProposals('s1').length, 0)
    } finally {
      service.dispose()
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
