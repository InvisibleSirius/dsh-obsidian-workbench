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

// ── Phase 3 Client：session/vault/path 对应关系 ──

test('listProposals: session/vault/path 三重过滤（Reader 轮询语义）', async () => {
  const root = mkdtempSync(join(tmpdir(), 'obw-pp6-'))
  try {
    writeFileSync(join(root, 'n.md'), '甲\n')
    writeFileSync(join(root, 'sub.md'), '乙\n')
    const service = makeService(root)
    try {
      // s1 + n.md：应命中
      const p1 = service.createProposal({
        sessionId: 's1', vaultId: 'v1', path: 'n.md',
        oldText: '甲', newText: '乙', reason: '改写', expectedHash: 'h',
      })
      assert.equal(p1.ok, true)
      // s1 + sub.md：同 session 不同 path
      const p2 = service.createProposal({
        sessionId: 's1', vaultId: 'v1', path: 'sub.md',
        oldText: '乙', newText: '丙', reason: '精简', expectedHash: 'h',
      })
      assert.equal(p2.ok, true)
      // s2 + n.md：不同 session 同 path
      const p3 = service.createProposal({
        sessionId: 's2', vaultId: 'v1', path: 'n.md',
        oldText: '甲', newText: '丁', reason: '扩写', expectedHash: 'h',
      })
      assert.equal(p3.ok, true)

      // 按 session 过滤
      assert.equal(service.listProposals('s1').length, 2)
      assert.equal(service.listProposals('s2').length, 1)
      // 按 session + path 过滤
      assert.equal(service.listProposals('s1', 'n.md').length, 1)
      assert.equal(service.listProposals('s1', 'n.md')[0].proposalId, p1.proposal.proposalId)
      assert.equal(service.listProposals('s2', 'n.md').length, 1)
      assert.equal(service.listProposals('s2', 'n.md')[0].proposalId, p3.proposal.proposalId)
      // 按 session + path + vaultId 过滤
      assert.equal(service.listProposals('s1', 'n.md', 'v1').length, 1)
      assert.equal(service.listProposals('s1', 'n.md', 'other-vault').length, 0)
      assert.equal(service.listProposals('s1', 'none.md', 'v1').length, 0)
      assert.equal(service.listProposals('s9', 'n.md', 'v1').length, 0)

      // 状态过滤：已拒绝的建议不再出现在 pending 列表
      service.rejectProposal(p2.proposal.proposalId)
      assert.equal(service.listProposals('s1').length, 1)
      assert.equal(service.listProposals('s1')[0].proposalId, p1.proposal.proposalId)
    } finally {
      service.dispose()
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('undoState/undoLastAiEdit: 按 session 隔离（一次撤销语义）', async () => {
  const root = mkdtempSync(join(tmpdir(), 'obw-pp7-'))
  try {
    writeFileSync(join(root, 'n.md'), '原句。\n')
    const service = makeService(root)
    try {
      const hash = sha256(readFileSync(join(root, 'n.md'), 'utf8'))
      const r = service.createProposal({
        sessionId: 'sA', vaultId: 'v1', path: 'n.md',
        oldText: '原句。', newText: 'AI 改写句。', reason: '改写', expectedHash: hash,
      })
      const acc = await service.acceptProposal(r.proposal.proposalId)
      assert.equal(acc.ok, true)
      // sA 有撤销能力，其它 session 没有
      assert.equal(service.undoState('sA').available, true)
      assert.equal(service.undoState('sB').available, false)
      const undo = await service.undoLastAiEdit('sA')
      assert.equal(undo.ok, true)
      assert.equal(readFileSync(join(root, 'n.md'), 'utf8'), '原句。\n')
      assert.equal(service.undoState('sA').available, false)
      // 第二次撤销 → not_found（一次撤销）
      const again = await service.undoLastAiEdit('sA')
      assert.equal(again.ok, false)
      assert.equal(again.code, 'not_found')
      // 其它 session 撤销 → not_found
      const other = await service.undoLastAiEdit('sB')
      assert.equal(other.ok, false)
      assert.equal(other.code, 'not_found')
    } finally {
      service.dispose()
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
