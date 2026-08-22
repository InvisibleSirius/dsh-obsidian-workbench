/** Authenticated Obsidian HUD -> authorized Vault -> session ContextBus route contract. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ContextBus } from '../lib/vault/context-bus.js'
import { HudBridgeService } from '../lib/vault/hud-bridge.js'
import { VaultService } from '../lib/vault/service.js'
import { registerWebRoutes } from '../lib/vault/web.js'

function call(handler, { method = 'GET', url = '', body, authorization } = {}) {
  return new Promise((resolve) => {
    const response = {
      status: 0,
      headers: {},
      payload: '',
      writeHead(status, headers) { this.status = status; Object.assign(this.headers, headers) },
      end(data) { this.payload = String(data ?? ''); resolve(this) },
    }
    const request = {
      method,
      url,
      headers: authorization ? { authorization } : {},
      on(event, callback) {
        if (event === 'data' && body !== undefined) callback(Buffer.from(JSON.stringify(body)))
        if (event === 'end') queueMicrotask(callback)
      },
      destroy() {},
    }
    void Promise.resolve(handler(request, response))
  })
}

test('external routes require token and claim only through an authorized Vault', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'obw-hud-route-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  writeFileSync(join(root, 'note.md'), '# 标题\n\n可信选区\n')
  const cfg = {
    vaults: [{ id: 'v1', name: '测试库', path: root, root, confirmed: true, allowWrite: false, addedAt: 1 }],
    activeVaultId: 'v1', writeMode: 'ask', maxFileBytes: 1024 * 1024, maxContextChars: 24_000,
    excludeDirs: [], excludePatterns: [], backupEnabled: true, watchEnabled: false, maxSearchResults: 50,
  }
  const service = new VaultService({
    config: {
      get() { return cfg },
      async update(patch) { Object.assign(cfg, patch) },
      watch() { return () => {} },
      replace() { throw new Error('unused') },
    },
    approval: { async request() { return 'rejected' } },
  })
  const token = 'route-token-'.padEnd(64, 'x')
  const bridge = new HudBridgeService({ dshRoot: root, token })
  const bus = new ContextBus()
  const routes = new Map()
  const scope = {
    webServer: { register(route) { routes.set(route.path, route.handler); return () => {} } },
    effect(register) { register() },
    agents: { get(id) { return id === 'session-1' ? { session: { events: [{ seq: 41 }] } } : undefined } },
  }
  registerWebRoutes(scope, service, bus, bridge)
  const auth = `Bearer ${token}`
  const context = {
    deviceId: 'obsidian-test', source: 'obsidian', vaultName: '测试库', path: 'note.md', title: 'note',
    selectionText: '可信选区', startLine: 3, endLine: 3,
  }

  const denied = await call(routes.get('/obsidian-workbench/bridge/external-context'), {
    method: 'POST', url: '/obsidian-workbench/bridge/external-context', body: context,
  })
  assert.equal(denied.status, 401)

  const synced = await call(routes.get('/obsidian-workbench/bridge/external-context'), {
    method: 'POST', url: '/obsidian-workbench/bridge/external-context', body: context, authorization: auth,
  })
  assert.equal(synced.status, 200)

  const asked = await call(routes.get('/obsidian-workbench/bridge/external-ask'), {
    method: 'POST', url: '/obsidian-workbench/bridge/external-ask', body: { question: '这段是什么意思？', context }, authorization: auth,
  })
  assert.equal(asked.status, 200)
  const requestId = JSON.parse(asked.payload).request.id

  const claimed = await call(routes.get('/obsidian-workbench/bridge/claim'), {
    method: 'POST', url: '/obsidian-workbench/bridge/claim', body: { request_id: requestId, session_id: 'session-1' },
  })
  assert.equal(claimed.status, 200)
  const claimBody = JSON.parse(claimed.payload)
  assert.equal(claimBody.question, '这段是什么意思？')
  assert.equal(claimBody.addedEntries, 1)
  const entries = bus.list('session-1')
  assert.equal(entries.length, 1)
  assert.equal(entries[0].kind, 'selection')
  assert.equal(entries[0].content, '可信选区')
  assert.equal(entries[0].relPath, 'note.md')

  const submitted = await call(routes.get('/obsidian-workbench/bridge/submitted'), {
    method: 'POST', url: '/obsidian-workbench/bridge/submitted', body: { request_id: requestId, session_id: 'session-1' },
  })
  assert.equal(submitted.status, 200)

  const approvalPromise = bridge.beginApproval({
    id: 'approval-route-1', sessionId: 'session-1', toolName: 'obsidian_update_note', reason: '修改：note.md',
  })
  assert.ok(approvalPromise)
  const awaitingApproval = await call(routes.get('/obsidian-workbench/bridge/external-result'), {
    url: `/obsidian-workbench/bridge/external-result?id=${requestId}`, authorization: auth,
  })
  assert.equal(JSON.parse(awaitingApproval.payload).request.status, 'awaiting_approval')
  assert.equal(JSON.parse(awaitingApproval.payload).request.approval.toolName, 'obsidian_update_note')
  const unauthenticatedApproval = await call(routes.get('/obsidian-workbench/bridge/external-approval'), {
    method: 'POST', body: { request_id: requestId, approval_id: 'approval-route-1', action: 'allow_once' },
  })
  assert.equal(unauthenticatedApproval.status, 401)
  const mismatchedApproval = await call(routes.get('/obsidian-workbench/bridge/external-approval'), {
    method: 'POST', authorization: auth,
    body: { request_id: requestId, approval_id: 'approval-wrong', action: 'allow_once' },
  })
  assert.equal(mismatchedApproval.status, 409)
  const allowedApproval = await call(routes.get('/obsidian-workbench/bridge/external-approval'), {
    method: 'POST', authorization: auth,
    body: { request_id: requestId, approval_id: 'approval-route-1', action: 'allow_once' },
  })
  assert.equal(allowedApproval.status, 200)
  assert.equal(JSON.parse(allowedApproval.payload).request.approval.outcome, 'allowed-once')
  assert.equal(await approvalPromise, 'allowed-once')
  const repeatedApproval = await call(routes.get('/obsidian-workbench/bridge/external-approval'), {
    method: 'POST', authorization: auth,
    body: { request_id: requestId, approval_id: 'approval-route-1', action: 'reject' },
  })
  assert.equal(repeatedApproval.status, 409)

  bridge.onSessionEvent('session-1', { type: 'turn/start', seq: 42, data: { turn: 1 } })
  bridge.onSessionEvent('session-1', { type: 'assistant/message', seq: 43, data: { turn: 1, step: 1, message: { content: [{ type: 'text', text: '这是回答。' }] } } })
  bridge.onSessionEvent('session-1', { type: 'turn/end', seq: 44, data: { turn: 1, reason: 'complete' } })
  const result = await call(routes.get('/obsidian-workbench/bridge/external-result'), {
    url: `/obsidian-workbench/bridge/external-result?id=${requestId}`, authorization: auth,
  })
  assert.equal(result.status, 200)
  assert.equal(JSON.parse(result.payload).request.responseText, '这是回答。')
})

test('unrecognized Vault context is rejected before session context injection', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'obw-hud-untrusted-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const cfg = {
    vaults: [], activeVaultId: '', writeMode: 'ask', maxFileBytes: 1024, maxContextChars: 100,
    excludeDirs: [], excludePatterns: [], backupEnabled: false, watchEnabled: false, maxSearchResults: 10,
  }
  const service = new VaultService({
    config: { get() { return cfg }, async update() {}, watch() { return () => {} }, replace() { throw new Error('unused') } },
    approval: { async request() { return 'rejected' } },
  })
  const bridge = new HudBridgeService({ dshRoot: root, token: 'z'.repeat(64) })
  const bus = new ContextBus()
  const routes = new Map()
  registerWebRoutes({
    webServer: { register(route) { routes.set(route.path, route.handler); return () => {} } },
    effect(register) { register() },
    agents: { get() { return { session: { events: [] } } } },
  }, service, bus, bridge)
  const created = bridge.createRequest({ question: '越权吗？', context: {
    deviceId: 'bad', source: 'obsidian', vaultName: '未授权库', path: 'secret.md', title: 'secret', selectionText: '', startLine: 1, endLine: 1,
  } }, 'obsidian')
  assert.equal(created.ok, true)
  const response = await call(routes.get('/obsidian-workbench/bridge/claim'), {
    method: 'POST', url: '/obsidian-workbench/bridge/claim', body: { request_id: created.request.id, session_id: 's' },
  })
  assert.equal(response.status, 400)
  assert.equal(JSON.parse(response.payload).code, 'vault_not_authorized')
  assert.equal(bus.list('s').length, 0)
  assert.equal(bridge.request(created.request.id)?.status, 'error')
})

test('edit and capture bridge routes expose Diff and enforce request ownership before write', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'obw-hud-edit-route-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  writeFileSync(join(root, 'note.md'), '# 标题\n\n原始选区\n')
  const cfg = {
    vaults: [{ id: 'v1', name: '测试库', path: root, root, confirmed: true, allowWrite: true, addedAt: 1 }],
    activeVaultId: 'v1', writeMode: 'ask', maxFileBytes: 1024 * 1024, maxContextChars: 24_000,
    excludeDirs: [], excludePatterns: [], backupEnabled: true, watchEnabled: false, maxSearchResults: 50,
  }
  const service = new VaultService({
    config: { get() { return cfg }, async update(patch) { Object.assign(cfg, patch) }, watch() { return () => {} }, replace() { throw new Error('unused') } },
    approval: { async request() { return 'rejected' } },
  })
  const token = 'edit-route-token'.padEnd(64, 'q')
  const auth = `Bearer ${token}`
  const bridge = new HudBridgeService({ dshRoot: root, token })
  const bus = new ContextBus()
  const routes = new Map()
  registerWebRoutes({
    webServer: { register(route) { routes.set(route.path, route.handler); return () => {} } },
    effect(register) { register() },
    agents: { get() { return { session: { events: [{ seq: 2 }] } } } },
  }, service, bus, bridge)
  const context = {
    deviceId: 'obsidian-edit', source: 'obsidian', vaultName: '测试库', path: 'note.md', title: 'note',
    selectionText: '原始选区', startLine: 3, endLine: 3,
  }

  const editResponse = await call(routes.get('/obsidian-workbench/bridge/external-ask'), {
    method: 'POST', url: '/obsidian-workbench/bridge/external-ask', authorization: auth,
    body: { question: '使其更严谨', intent: 'edit', operation: '学术化', customInstruction: '不要增加事实', context },
  })
  assert.equal(editResponse.status, 200)
  const editRequest = JSON.parse(editResponse.payload).request
  assert.equal(editRequest.intent, 'edit')
  const claim = await call(routes.get('/obsidian-workbench/bridge/claim'), {
    method: 'POST', url: '/obsidian-workbench/bridge/claim', body: { request_id: editRequest.id, session_id: 'session-edit' },
  })
  assert.equal(claim.status, 200)
  const action = bus.getAiAction('session-edit')
  assert.equal(action.requestId, editRequest.id)
  assert.equal(action.operation, '学术化')
  assert.equal(action.selectionText, '原始选区')
  assert.match(action.hiddenInstructions, /request_id/)
  assert.equal(bus.list('session-edit')[0].hidden, true)

  const proposal = service.createProposal({
    sessionId: 'session-edit', requestId: editRequest.id, vaultId: 'v1', path: 'note.md',
    oldText: '原始选区', newText: '严谨选区', reason: '学术化', expectedHash: action.expectedHash,
  })
  assert.equal(proposal.ok, true)
  const editResult = await call(routes.get('/obsidian-workbench/bridge/external-result'), {
    url: `/obsidian-workbench/bridge/external-result?id=${editRequest.id}`, authorization: auth,
  })
  assert.equal(JSON.parse(editResult.payload).proposal.proposalId, proposal.proposal.proposalId)
  const mismatched = await call(routes.get('/obsidian-workbench/bridge/external-proposal'), {
    method: 'POST', url: '/obsidian-workbench/bridge/external-proposal', authorization: auth,
    body: { request_id: editRequest.id, proposal_id: 'wrong', action: 'accept' },
  })
  assert.equal(mismatched.status, 409)
  assert.equal(readFileSync(join(root, 'note.md'), 'utf8'), '# 标题\n\n原始选区\n')
  const rejected = await call(routes.get('/obsidian-workbench/bridge/external-proposal'), {
    method: 'POST', url: '/obsidian-workbench/bridge/external-proposal', authorization: auth,
    body: { request_id: editRequest.id, proposal_id: proposal.proposal.proposalId, action: 'reject' },
  })
  assert.equal(rejected.status, 200)
  assert.equal(readFileSync(join(root, 'note.md'), 'utf8'), '# 标题\n\n原始选区\n')

  const captureResponse = await call(routes.get('/obsidian-workbench/bridge/external-ask'), {
    method: 'POST', url: '/obsidian-workbench/bridge/external-ask', authorization: auth,
    body: { question: '记录这条灵感', intent: 'capture', capturePath: 'Inbox/AI 快速捕获.md', context },
  })
  assert.equal(captureResponse.status, 200)
  const captureBody = JSON.parse(captureResponse.payload)
  assert.equal(captureBody.request.status, 'complete')
  assert.equal(captureBody.proposal.mode, 'create')
  assert.equal(existsSync(join(root, 'Inbox', 'AI 快速捕获.md')), false)
  const captureAccepted = await call(routes.get('/obsidian-workbench/bridge/external-proposal'), {
    method: 'POST', url: '/obsidian-workbench/bridge/external-proposal', authorization: auth,
    body: { request_id: captureBody.request.id, proposal_id: captureBody.proposal.proposalId, action: 'accept' },
  })
  assert.equal(captureAccepted.status, 200)
  const captured = readFileSync(join(root, 'Inbox', 'AI 快速捕获.md'), 'utf8')
  assert.match(captured, /记录这条灵感/)
  assert.match(captured, /\[vault:测试库\/note\.md:L3\]/)
})
