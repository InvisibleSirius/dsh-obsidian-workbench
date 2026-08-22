/**
 * Gate 1 / alpha.3：Vault 连接状态机测试。
 * 覆盖：切换 Vault 全链路、慢索引模拟（渐进 + 耗时）、后端失败可重试、重复点击保护、超时。
 * 纯逻辑（reducer + connector，API/时钟注入），不依赖 DOM。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  initialVaultPhase,
  vaultPhaseReducer,
  vaultStatusText,
  vaultStatusGlyph,
  vaultIndexStatusText,
  vaultElapsedMs,
  formatElapsed,
  hydrateVaultPhase,
  isVaultBusy,
} from '../lib/client/vault/state.js'
import { createVaultConnector } from '../lib/client/vault/connector.js'

const flush = () => new Promise((resolve) => setImmediate(resolve))

/** 可控假时钟：now 手动推进，interval 到期触发。 */
class FakeTimers {
  constructor() {
    this.now = 1000
    this.seq = 0
    this.intervals = new Map()
  }

  api() {
    return {
      now: () => this.now,
      setInterval: (cb, ms) => {
        const id = ++this.seq
        this.intervals.set(id, { cb, ms, next: this.now + ms })
        return id
      },
      clearInterval: (id) => {
        this.intervals.delete(id)
      },
    }
  }

  advance(ms) {
    this.now += ms
    for (;;) {
      let due = null
      for (const t of this.intervals.values()) {
        if (t.next <= this.now && (!due || t.next < due.next)) due = t
      }
      if (!due) break
      due.next = this.now + due.ms
      due.cb()
    }
  }
}

// ── 一、reducer：状态机迁移 ──

test('切换 Vault：disconnected → connecting → indexing → connected，再切换回 connecting', () => {
  let s = initialVaultPhase()
  assert.equal(s.phase, 'disconnected')

  s = vaultPhaseReducer(s, { type: 'request' }, 1000)
  assert.equal(s.phase, 'connecting')
  assert.equal(s.startedAt, 1000)
  assert.equal(isVaultBusy(s), true)
  assert.equal(vaultStatusText(s), '正在连接 Vault')
  assert.equal(vaultStatusGlyph(s), '🟡')

  s = vaultPhaseReducer(s, { type: 'activate-ok' }, 1100)
  assert.equal(s.phase, 'indexing')
  assert.equal(s.indexingStartedAt, 1100)
  assert.equal(isVaultBusy(s), true)
  assert.equal(vaultStatusText(s), '正在建立索引')
  assert.equal(vaultStatusGlyph(s), '🔄')
  assert.equal(vaultIndexStatusText(s), '索引中')

  s = vaultPhaseReducer(s, { type: 'index-done', files: 12, headings: 5, lastIndexAt: 1600 }, 1600)
  assert.equal(s.phase, 'connected')
  assert.equal(isVaultBusy(s), false)
  assert.equal(s.files, 12)
  assert.equal(s.headings, 5)
  assert.equal(s.finishedAt, 1600)
  assert.equal(vaultStatusText(s), '已连接')
  assert.equal(vaultStatusGlyph(s), '✅')
  assert.equal(vaultIndexStatusText(s), '索引完成')

  // 再次切换：connected → connecting（状态机可复用）
  s = vaultPhaseReducer(s, { type: 'request' }, 2000)
  assert.equal(s.phase, 'connecting')
  assert.equal(s.startedAt, 2000)
})

test('慢索引模拟：index-progress 渐进更新文件数/标题数，耗时随 now 增长，完成收敛', () => {
  let s = vaultPhaseReducer(initialVaultPhase(), { type: 'request' }, 1000)
  s = vaultPhaseReducer(s, { type: 'activate-ok' }, 1050)

  s = vaultPhaseReducer(s, { type: 'index-progress', files: 3 }, 1300)
  assert.equal(s.phase, 'indexing')
  assert.equal(s.files, 3)
  assert.equal(vaultElapsedMs(s, 1300), 250)
  assert.equal(formatElapsed(vaultElapsedMs(s, 1300)), '<1s')

  s = vaultPhaseReducer(s, { type: 'index-progress', files: 7, headings: 2 }, 1600)
  assert.equal(s.files, 7)
  assert.equal(s.headings, 2)
  assert.equal(vaultElapsedMs(s, 1600), 550)

  s = vaultPhaseReducer(s, { type: 'index-done', files: 10, headings: 4, lastIndexAt: 2000 }, 2000)
  assert.equal(s.phase, 'connected')
  assert.equal(s.files, 10)
  // 完成后耗时 = finishedAt - indexingStartedAt
  assert.equal(vaultElapsedMs(s, 3000), 950)
  assert.equal(formatElapsed(950), '<1s')
  assert.equal(vaultIndexStatusText(s), '索引完成')
})

test('后端失败：fail → error（含错误信息）；error 可重试回 connecting', () => {
  let s = vaultPhaseReducer(initialVaultPhase(), { type: 'request' }, 1000)
  s = vaultPhaseReducer(s, { type: 'fail', message: 'Vault 不存在' }, 1100)
  assert.equal(s.phase, 'error')
  assert.equal(s.error, 'Vault 不存在')
  assert.equal(vaultStatusText(s), '连接失败')
  assert.equal(vaultStatusGlyph(s), '⛔')
  assert.equal(isVaultBusy(s), false)

  // 错误可重试
  s = vaultPhaseReducer(s, { type: 'request' }, 1200)
  assert.equal(s.phase, 'connecting')
  assert.equal(s.startedAt, 1200)
})

test('重复点击：connecting/indexing 期间 request 不重复迁移（返回原状态）', () => {
  let s = vaultPhaseReducer(initialVaultPhase(), { type: 'request' }, 1000)
  const again = vaultPhaseReducer(s, { type: 'request' }, 1005)
  assert.equal(again, s, 'connecting 中重复 request 应保持原状态')
  assert.equal(again.phase, 'connecting')

  s = vaultPhaseReducer(s, { type: 'activate-ok' }, 1100)
  const third = vaultPhaseReducer(s, { type: 'request' }, 1200)
  assert.equal(third, s, 'indexing 中重复 request 应保持原状态')
  assert.equal(third.phase, 'indexing')
})

test('formatElapsed：<1s / 秒 / 分钟格式', () => {
  assert.equal(formatElapsed(null), '—')
  assert.equal(formatElapsed(undefined), '—')
  assert.equal(formatElapsed(0), '<1s')
  assert.equal(formatElapsed(500), '<1s')
  assert.equal(formatElapsed(2400), '2.4s')
  assert.equal(formatElapsed(3000), '3s')
  assert.equal(formatElapsed(65000), '1m5s')
  assert.equal(formatElapsed(120000), '2m')
})

test('页面刷新水合：活动 Vault 恢复 connected，非活动旧终态回到 disconnected', () => {
  const connected = hydrateVaultPhase(undefined, {
    active: true,
    indexing: false,
    stats: { files: 0, headings: 0, lastSyncAt: null },
  }, 5000)
  assert.equal(connected.phase, 'connected', '空 Vault 的 0 文件也是合法完成态')
  assert.equal(connected.files, 0)

  const lazyAfterRestart = hydrateVaultPhase(undefined, {
    active: true,
    indexing: false,
    stats: null,
  }, 5000)
  assert.equal(lazyAfterRestart.phase, 'connected', '服务重启后按需索引尚未加载时仍是已连接')
  assert.equal(lazyAfterRestart.files, undefined, '未知数量不得伪造成 0')

  const stale = hydrateVaultPhase({ phase: 'connected', files: 8 }, {
    active: false,
    indexing: false,
    stats: { files: 8, headings: 2, lastSyncAt: 4000 },
  }, 5000)
  assert.equal(stale.phase, 'disconnected', '切走后旧 Vault 不应残留已连接')
})

test('页面刷新水合：后端索引中可恢复进度，本地 pending/error 不被刷新覆盖', () => {
  const indexing = hydrateVaultPhase(undefined, {
    active: true,
    indexing: true,
    stats: { files: 3, headings: 1 },
  }, 5000)
  assert.equal(indexing.phase, 'indexing')
  assert.equal(indexing.files, 3)
  assert.equal(indexing.indexingStartedAt, 5000)

  const localPending = { phase: 'connecting', startedAt: 4500 }
  assert.equal(hydrateVaultPhase(localPending, { active: false }, 5000), localPending)
  const localError = { phase: 'error', error: '权限不足', finishedAt: 4900 }
  assert.equal(hydrateVaultPhase(localError, { active: false }, 5000), localError)
})

// ── 二、connector：编排（激活 + 轮询 + 收敛）──

test('connector：切换 Vault → 立即 connecting → indexing（慢索引渐进）→ connected', async () => {
  const timers = new FakeTimers()
  const events = []
  let fetchCalls = 0
  const connector = createVaultConnector({
    api: {
      activate: async () => {
        events.push(['activate'])
        return { ok: true }
      },
      fetchIndex: async () => {
        fetchCalls += 1
        if (fetchCalls === 1) return { files: 1, headings: 0, indexing: true, ready: false }
        if (fetchCalls === 2) return { files: 3, headings: 1, indexing: true, ready: false }
        return { files: 5, headings: 2, lastIndexAt: timers.now, indexing: false, ready: true }
      },
    },
    timers: timers.api(),
    pollIntervalMs: 100,
    timeoutMs: 10000,
    onState: (id, s) => events.push(['state', id, s.phase, s.files ?? null]),
  })

  const result = connector.connect('v1')
  assert.equal(result.accepted, true)
  // 点击后立即反馈：无需等待任何网络往返
  assert.equal(connector.stateOf('v1').phase, 'connecting')

  await flush()
  assert.equal(connector.stateOf('v1').phase, 'indexing', 'activate 成功进入索引阶段')
  await flush()
  assert.equal(events.at(-1)[2], 'indexing')
  assert.equal(events.at(-1)[3], 1, '首查即反馈渐进文件数')

  timers.advance(100)
  await flush()
  assert.equal(events.at(-1)[3], 3, '慢索引期间文件数渐进')

  timers.advance(100)
  await flush()
  assert.equal(connector.stateOf('v1').phase, 'connected')
  assert.equal(events.at(-1)[2], 'connected')
  assert.equal(events.at(-1)[3], 5)

  const finalState = connector.stateOf('v1')
  assert.equal(finalState.files, 5)
  assert.equal(finalState.headings, 2)
  assert.ok(finalState.finishedAt != null)
  connector.dispose()
})

test('connector：空 Vault（0 文件）只要后端声明 ready 也应完成，不得超时', async () => {
  const timers = new FakeTimers()
  const connector = createVaultConnector({
    api: {
      activate: async () => ({ ok: true }),
      fetchIndex: async () => ({ files: 0, headings: 0, lastIndexAt: null, indexing: false, ready: true }),
    },
    timers: timers.api(),
    pollIntervalMs: 100,
    timeoutMs: 500,
    onState: () => {},
  })
  connector.connect('empty')
  await flush()
  assert.equal(connector.stateOf('empty').phase, 'connected')
  assert.equal(connector.stateOf('empty').files, 0)
  connector.dispose()
})

test('connector：后端失败 → error 可重试；重试成功收敛 connected', async () => {
  const timers = new FakeTimers()
  let fails = true
  const connector = createVaultConnector({
    api: {
      activate: async () => {
        if (fails) return { ok: false, message: 'Vault 不存在' }
        return { ok: true }
      },
      fetchIndex: async () => ({ files: 2, headings: 1, indexing: false, ready: true }),
    },
    timers: timers.api(),
    pollIntervalMs: 100,
    timeoutMs: 10000,
    onState: () => {},
  })

  connector.connect('v1')
  await flush()
  const failed = connector.stateOf('v1')
  assert.equal(failed.phase, 'error')
  assert.equal(failed.error, 'Vault 不存在')

  // 错误可重试
  fails = false
  const retry = connector.connect('v1')
  assert.equal(retry.accepted, true)
  assert.equal(connector.stateOf('v1').phase, 'connecting')
  await flush()
  assert.equal(connector.stateOf('v1').phase, 'connected')
  connector.dispose()
})

test('connector：重复点击——activate 未返回/索引进行中再次 connect 均被拒绝（busy）', async () => {
  const timers = new FakeTimers()
  let resolveActivate
  let fetchCalls = 0
  const events = []
  const connector = createVaultConnector({
    api: {
      activate: () => new Promise((resolve) => { resolveActivate = resolve }),
      fetchIndex: async () => {
        fetchCalls += 1
        if (fetchCalls === 1) return { files: 0, headings: 0, indexing: true, ready: false }
        return { files: 1, headings: 0, indexing: false, ready: true }
      },
    },
    timers: timers.api(),
    pollIntervalMs: 100,
    timeoutMs: 10000,
    onState: (id, s) => events.push([id, s.phase]),
  })

  const first = connector.connect('v1')
  assert.equal(first.accepted, true)
  assert.equal(events.at(-1)[1], 'connecting')

  // 连接进行中（activate 未返回）：重复点击拒绝
  const second = connector.connect('v1')
  assert.equal(second.accepted, false)
  assert.equal(second.reason, 'busy')

  // activate 成功 → indexing（索引未就绪，仍拒绝重复点击）
  resolveActivate({ ok: true })
  await flush()
  assert.equal(events.at(-1)[1], 'indexing')
  const third = connector.connect('v1')
  assert.equal(third.accepted, false)
  assert.equal(third.reason, 'busy')

  // 索引就绪 → connected，之后可再次切换
  timers.advance(100)
  await flush()
  assert.equal(events.at(-1)[1], 'connected')
  const fourth = connector.connect('v1')
  assert.equal(fourth.accepted, true)
  connector.dispose()
})

test('connector：索引超时 → error（含超时提示），可重试', async () => {
  const timers = new FakeTimers()
  const connector = createVaultConnector({
    api: {
      activate: async () => ({ ok: true }),
      fetchIndex: async () => ({ files: 0, headings: 0, indexing: true, ready: false }),
    },
    timers: timers.api(),
    pollIntervalMs: 100,
    timeoutMs: 500,
    onState: () => {},
  })

  connector.connect('v1')
  await flush()
  timers.advance(600)
  await flush()
  const s = connector.stateOf('v1')
  assert.equal(s.phase, 'error')
  assert.match(s.error, /超时/)

  const retry = connector.connect('v1')
  assert.equal(retry.accepted, true)
  connector.dispose()
})
