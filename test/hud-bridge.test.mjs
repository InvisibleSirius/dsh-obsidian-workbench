/**
 * HUD bridge lifecycle/security regression tests.
 * Run after `npm run build` so tests exercise the shipped lib output.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HudBridgeService, normalizeHudBridgeContext } from '../lib/vault/hud-bridge.js'

const context = (overrides = {}) => ({
  deviceId: 'obsidian-test',
  source: 'obsidian',
  vaultName: 'Sirius',
  path: '教材/测试笔记.md',
  title: '测试笔记',
  selectionText: '选中的事实',
  startLine: 12,
  endLine: 12,
  ...overrides,
})

test('context normalization rejects absolute/traversal paths and bounds untrusted fields', () => {
  assert.equal(normalizeHudBridgeContext(context({ path: '../secret.md' })), null)
  assert.equal(normalizeHudBridgeContext(context({ path: '/tmp/secret.md' })), null)
  assert.equal(normalizeHudBridgeContext(context({ path: 'C:/secret.md' })), null)
  const normalized = normalizeHudBridgeContext(context({ path: './教材//测试笔记.md', startLine: -2, endLine: 1 }))
  assert.ok(normalized)
  assert.equal(normalized.path, '教材/测试笔记.md')
  assert.equal(normalized.startLine, 1)
  assert.equal(normalized.endLine, 1)
  assert.equal(normalized.source, 'obsidian')
})

test('production token is random, persisted with 0600 mode, and compared as bearer auth', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'obw-hud-token-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const bridge = new HudBridgeService({ dshRoot: root })
  const token = readFileSync(bridge.tokenPath, 'utf8').trim()
  assert.match(token, /^[a-f0-9]{64}$/)
  assert.equal(statSync(bridge.tokenPath).mode & 0o777, 0o600)
  assert.equal(bridge.authenticate(`Bearer ${token}`), true)
  assert.equal(bridge.authenticate(`Bearer ${token}x`), false)
  assert.equal(bridge.authenticate(undefined), false)
})

test('fresh context expires for automatic attachment without discarding audit visibility', () => {
  let now = 1_000
  const bridge = new HudBridgeService({ dshRoot: '/tmp/obw-unused', token: 'a'.repeat(64), now: () => now })
  assert.equal(bridge.updateContext(context()).ok, true)
  assert.equal(bridge.latestContext(false).fresh, true)
  now += 20_001
  assert.equal(bridge.latestContext(false).context, null)
  assert.equal(bridge.latestContext(true).context?.path, '教材/测试笔记.md')
  const request = bridge.createRequest({ question: '此时不应附带过期上下文' }, 'obsidian')
  assert.equal(request.ok, true)
  assert.equal(request.request.context, null)
})

test('one active request per session; host events stream and complete the matching turn', () => {
  let now = 2_000
  const bridge = new HudBridgeService({ dshRoot: '/tmp/obw-unused', token: 'b'.repeat(64), now: () => ++now })
  const first = bridge.createRequest({ question: '解释选区', context: context() }, 'obsidian')
  const second = bridge.createRequest({ question: '继续总结', context: context() }, 'harness')
  assert.equal(first.ok, true)
  assert.equal(second.ok, true)

  assert.equal(bridge.reserve(first.request.id, 'session-1', 10)?.status, 'preparing')
  assert.equal(bridge.reserve(second.request.id, 'session-1', 10), null, 'same session must not claim two live turns')
  assert.equal(bridge.cancel(first.request.id), null, 'claimed request cannot pretend to abort a model turn')
  assert.equal(bridge.markSubmitted(first.request.id)?.status, 'submitted')

  bridge.onSessionEvent('session-1', { type: 'assistant/chunk', seq: 11, data: { turn: 99, step: 1, chunk: { type: 'text-delta', text: 'ignored before turn/start' } } })
  assert.equal(bridge.request(first.request.id)?.partialText, '')
  bridge.onSessionEvent('session-1', { type: 'turn/start', seq: 12, data: { turn: 7 } })
  bridge.onSessionEvent('session-1', { type: 'assistant/chunk', seq: 13, data: { turn: 7, step: 1, chunk: { type: 'text-delta', text: '流式' } } })
  assert.equal(bridge.request(first.request.id)?.partialText, '流式')
  bridge.onSessionEvent('session-1', { type: 'assistant/message', seq: 14, data: { turn: 7, step: 1, message: { content: [{ type: 'text', text: '最终回答' }] } } })
  bridge.onSessionEvent('session-1', { type: 'turn/end', seq: 15, data: { turn: 7, reason: 'complete' } })
  const complete = bridge.request(first.request.id)
  assert.equal(complete?.status, 'complete')
  assert.equal(complete?.responseText, '最终回答')

  assert.equal(bridge.reserve(second.request.id, 'session-1', 15)?.status, 'preparing', 'next request can run after completion')
  bridge.markSessionDisposed('session-1')
  assert.equal(bridge.request(second.request.id)?.status, 'error')
})

test('only Obsidian-origin turns claim approvals and each decision is one-shot', async () => {
  let now = 3_000
  const bridge = new HudBridgeService({ dshRoot: '/tmp/obw-unused', token: 'e'.repeat(64), now: () => ++now })
  const external = bridge.createRequest({ question: '修改笔记', context: context() }, 'obsidian')
  assert.equal(external.ok, true)
  bridge.reserve(external.request.id, 'session-approval')
  bridge.markSubmitted(external.request.id)

  const pending = bridge.beginApproval({
    id: 'approval-1', sessionId: 'session-approval', toolName: 'obsidian_update_note', reason: '修改：教材/测试笔记.md',
  })
  assert.ok(pending)
  const awaiting = bridge.request(external.request.id)
  assert.equal(awaiting?.status, 'awaiting_approval')
  assert.equal(awaiting?.approval?.status, 'pending')
  assert.equal(awaiting?.approval?.toolName, 'obsidian_update_note')

  const mismatch = bridge.resolveApproval({ requestId: external.request.id, approvalId: 'wrong', outcome: 'allowed-once' })
  assert.equal(mismatch.ok, false)
  const allowed = bridge.resolveApproval({ requestId: external.request.id, approvalId: 'approval-1', outcome: 'allowed-once' })
  assert.equal(allowed.ok, true)
  assert.equal(await pending, 'allowed-once')
  assert.equal(bridge.request(external.request.id)?.status, 'streaming')
  assert.equal(bridge.request(external.request.id)?.approval?.outcome, 'allowed-once')
  assert.equal(bridge.resolveApproval({ requestId: external.request.id, approvalId: 'approval-1', outcome: 'rejected' }).ok, false)

  bridge.markComplete(external.request.id, '完成')
  const local = bridge.createRequest({ question: 'Harness 本地问题' }, 'harness')
  assert.equal(local.ok, true)
  bridge.reserve(local.request.id, 'session-local')
  bridge.markSubmitted(local.request.id)
  assert.equal(bridge.beginApproval({ id: 'approval-local', sessionId: 'session-local', toolName: 'bash' }), null)
})

test('queued request cancellation is real and terminal', () => {
  const bridge = new HudBridgeService({ dshRoot: '/tmp/obw-unused', token: 'c'.repeat(64) })
  const created = bridge.createRequest({ question: '不要发送' }, 'harness')
  assert.equal(created.ok, true)
  assert.equal(bridge.cancel(created.request.id)?.status, 'cancelled')
  assert.equal(bridge.nextPending(), null)
  assert.equal(bridge.reserve(created.request.id, 'session-1'), null)
})

test('bridge validates ask/edit/capture intents before queueing', () => {
  const bridge = new HudBridgeService({ dshRoot: '/tmp/obw-unused', token: 'd'.repeat(64) })
  const ask = bridge.createRequest({ question: '普通问题' }, 'harness')
  assert.equal(ask.ok, true)
  assert.equal(ask.request.intent, 'ask')

  const missingSelection = bridge.createRequest({ question: '改写', intent: 'edit', operation: '改写', context: context({ selectionText: '' }) }, 'obsidian')
  assert.equal(missingSelection.ok, false)
  assert.match(missingSelection.message, /非空选区/)

  const invalidOperation = bridge.createRequest({ question: '改写', intent: 'edit', operation: '删除文件', context: context() }, 'obsidian')
  assert.equal(invalidOperation.ok, false)
  assert.match(invalidOperation.message, /不支持/)

  const edit = bridge.createRequest({ question: '更严谨', intent: 'edit', operation: '学术化', customInstruction: '不要扩张结论', context: context() }, 'obsidian')
  assert.equal(edit.ok, true)
  assert.equal(edit.request.intent, 'edit')
  assert.equal(edit.request.operation, '学术化')
  assert.equal(edit.request.customInstruction, '不要扩张结论')

  const badCapture = bridge.createRequest({ question: '记下来', intent: 'capture', capturePath: '../逃逸.md' }, 'obsidian')
  assert.equal(badCapture.ok, false)
  const capture = bridge.createRequest({ question: '记下来', intent: 'capture', capturePath: 'Inbox/灵感.md' }, 'obsidian')
  assert.equal(capture.ok, true)
  assert.equal(capture.request.capturePath, 'Inbox/灵感.md')
  assert.equal(bridge.markComplete(capture.request.id, '预览完成', 'hud-test')?.status, 'complete')
  assert.equal(bridge.nextPending()?.id, ask.request.id)
})
