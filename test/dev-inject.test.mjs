/**
 * Gate 2：开发环境专用 Proposal 注入（不依赖真实模型）。
 * 覆盖：
 *  1. devInjectionEnabled 门控组合（NODE_ENV 未设置/生产 → 关；development/test → 开；
 *     显式测试开关即使生产也开）；
 *  2. HTTP 层完整链路：注入(不写盘) → 列表可见 → 拒绝(磁盘不变) →
 *     再注入 → 接受(同一 Markdown 文件变化) → 撤销(恢复) →
 *     expectedHash 不匹配 → 接受被拒(磁盘不变) → 门控关闭后端点 404；
 *  3. 静态断言：注入设施不进生产工具目录（src/vault/tools.ts）。
 * 运行前提：npm run build 已生成 lib/vault/*。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { devInjectionEnabled } from '../lib/vault/dev-inject.js'
import { VaultService } from '../lib/vault/service.js'
import { ContextBus } from '../lib/vault/context-bus.js'
import { registerWebRoutes } from '../lib/vault/web.js'

/** 伪造 webServer 注册表：capture 全部 /obsidian-workbench/* 处理器。 */
function makeHarness(root) {
  const routes = new Map()
  const scope = {
    webServer: {
      register(r) {
        routes.set(r.path, r.handler)
        return () => {}
      },
    },
    effect(fn) {
      fn()
    },
  }
  const cfg = {
    vaults: [{ id: 'v1', name: '库', path: root, root, confirmed: true, allowWrite: true, addedAt: 1 }],
    activeVaultId: 'v1',
    writeMode: 'ask',
    maxFileBytes: 1024 * 1024,
    maxContextChars: 24000,
    excludeDirs: [],
    excludePatterns: [],
    backupEnabled: true,
    watchEnabled: false,
    maxSearchResults: 50,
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
  registerWebRoutes(scope, service, new ContextBus())
  return { service, routes }
}

/** 用伪 req/res 调用已注册路由处理器（读 body / 捕获状态码与 JSON）。 */
function call(handler, { method = 'GET', url, body } = {}) {
  return new Promise((resolve) => {
    const res = {
      status: 0,
      headers: {},
      payload: '',
      writeHead(status, headers) {
        this.status = status
        Object.assign(this.headers, headers)
      },
      end(data) {
        this.payload = data
        resolve(this)
      },
    }
    const req = {
      method,
      url,
      headers: {},
      on(event, cb) {
        if (event === 'data') {
          if (body) cb(Buffer.from(body))
        } else if (event === 'end') {
          queueMicrotask(cb)
        } else if (event === 'error') {
          /* noop */
        }
      },
      destroy() {},
    }
    void Promise.resolve(handler(req, res))
  })
}

const q = (obj) => '?' + new URLSearchParams(obj).toString()

test('devInjectionEnabled：门控组合（生产/未设置关，development/test 开，显式开关优先）', () => {
  assert.equal(devInjectionEnabled({}), false)
  assert.equal(devInjectionEnabled({ NODE_ENV: 'production' }), false)
  assert.equal(devInjectionEnabled({ NODE_ENV: '' }), false)
  assert.equal(devInjectionEnabled({ NODE_ENV: 'development' }), true)
  assert.equal(devInjectionEnabled({ NODE_ENV: 'test' }), true)
  assert.equal(devInjectionEnabled({ NODE_ENV: 'production', DSH_OBSIDIAN_DEV_INJECT: '1' }), true)
  assert.equal(devInjectionEnabled({ DSH_OBSIDIAN_DEV_INJECT: 'true' }), true)
  assert.equal(devInjectionEnabled({ DSH_OBSIDIAN_DEV_INJECT: 'yes' }), true)
  assert.equal(devInjectionEnabled({ DSH_OBSIDIAN_DEV_INJECT: '0' }), false)
})

test('注入 → 拒绝磁盘不变 → 接受写盘 → 撤销恢复 → hash 冲突拒绝接受 → 门控关闭 404', async () => {
  const root = mkdtempSync(join(tmpdir(), 'obw-inj-'))
  const note = join(root, 'n.md')
  const original = '# 标题\n\n原始段落。\n'
  writeFileSync(note, original)
  const prev = process.env.DSH_OBSIDIAN_DEV_INJECT
  process.env.DSH_OBSIDIAN_DEV_INJECT = '1'
  const { service, routes } = makeHarness(root)
  try {
    // 门控开启
    const st = await call(routes.get('/obsidian-workbench/dev/status'), { url: '/obsidian-workbench/dev/status' })
    assert.equal(st.status, 200)
    assert.equal(JSON.parse(st.payload).devInjection, true)

    const inject = (oldText, newText, expectedHash) => call(routes.get('/obsidian-workbench/dev/proposal-inject'), {
      method: 'POST',
      url: '/obsidian-workbench/dev/proposal-inject',
      body: JSON.stringify({ session: 's1', vault_id: 'v1', path: 'n.md', old_text: oldText, new_text: newText, reason: '改写', expected_hash: expectedHash }),
    })
    const proposalsGet = () => call(routes.get('/obsidian-workbench/proposals'), { url: '/obsidian-workbench/proposals?session=s1&path=n.md&vault=v1' })
    const proposalsPost = (body) => call(routes.get('/obsidian-workbench/proposals'), { method: 'POST', url: '/obsidian-workbench/proposals?session=s1', body: JSON.stringify(body) })
    const fileState = async () => JSON.parse((await call(routes.get('/obsidian-workbench/file-state'), { url: q({ vault: 'v1', path: 'n.md' }) })).payload)

    // 1) 注入：只建建议，磁盘不变
    const r1 = await inject('原始段落。', '改写段落。', '')
    assert.equal(r1.status, 200)
    const p1 = JSON.parse(r1.payload)
    assert.equal(p1.ok, true)
    assert.equal(p1.proposal.status, 'pending')
    assert.equal(readFileSync(note, 'utf8'), original, '注入绝不写盘')

    // 2) 列表可见（Reader 轮询语义：session+path+vault 过滤）
    const l1 = JSON.parse((await proposalsGet()).payload)
    assert.equal(l1.proposals.length, 1)
    assert.equal(l1.proposals[0].proposalId, p1.proposal.proposalId)
    assert.equal(l1.proposals[0].oldText, '原始段落。')
    assert.equal(l1.proposals[0].newText, '改写段落。')

    // 3) 拒绝：磁盘不变，列表清空
    const rej = await proposalsPost({ action: 'reject', proposal_id: p1.proposal.proposalId })
    assert.equal(JSON.parse(rej.payload).ok, true)
    assert.equal(readFileSync(note, 'utf8'), original, '拒绝后磁盘不变')
    assert.equal(JSON.parse((await proposalsGet()).payload).proposals.length, 0)

    // 4) 再注入 → 接受：同一 Markdown 文件变化
    const fs1 = await fileState()
    const r2 = await inject('原始段落。', '改写段落。', fs1.contentHash)
    const p2 = JSON.parse(r2.payload).proposal
    const acc = await proposalsPost({ action: 'accept', proposal_id: p2.proposalId })
    assert.equal(acc.status, 200)
    assert.equal(JSON.parse(acc.payload).ok, true)
    assert.equal(readFileSync(note, 'utf8'), '# 标题\n\n改写段落。\n', '接受后同一 Markdown 文件变化')

    // 5) 撤销：恢复修改前内容
    const undo = await call(routes.get('/obsidian-workbench/undo-ai'), { method: 'POST', url: q({ session: 's1' }) })
    assert.equal(JSON.parse(undo.payload).ok, true)
    assert.equal(readFileSync(note, 'utf8'), original, '撤销后恢复原文')

    // 6) expectedHash 不匹配：接受被拒（409 conflict），磁盘不变
    const fs2 = await fileState()
    const r3 = await inject('原始段落。', '冲突写入。', fs2.contentHash)
    const p3 = JSON.parse(r3.payload).proposal
    writeFileSync(note, original + '外部修改。\n') // 模拟 AI 生成期间外部修改
    const acc3 = await proposalsPost({ action: 'accept', proposal_id: p3.proposalId })
    assert.equal(acc3.status, 409)
    assert.equal(JSON.parse(acc3.payload).code, 'conflict')
    assert.equal(readFileSync(note, 'utf8'), original + '外部修改。\n', '冲突时拒绝接受，未覆盖')

    // 7) 关闭门控（无显式开关且 NODE_ENV 未设置）→ 注入 404、status 报 false
    delete process.env.DSH_OBSIDIAN_DEV_INJECT
    const off = await inject('原始段落。', '无效。', '')
    assert.equal(off.status, 404)
    assert.equal(JSON.parse(off.payload).code, 'disabled')
    const st2 = await call(routes.get('/obsidian-workbench/dev/status'), { url: '/obsidian-workbench/dev/status' })
    assert.equal(JSON.parse(st2.payload).devInjection, false)
  } finally {
    if (prev === undefined) delete process.env.DSH_OBSIDIAN_DEV_INJECT
    else process.env.DSH_OBSIDIAN_DEV_INJECT = prev
    service.dispose()
    rmSync(root, { recursive: true, force: true })
  }
})

test('注入设施不进生产工具目录（tools.ts 静态断言）', () => {
  const toolsSource = readFileSync(new URL('../src/vault/tools.ts', import.meta.url), 'utf8')
  assert.equal(toolsSource.includes('dev-inject'), false, 'tools.ts 不得引用开发注入')
  assert.equal(toolsSource.includes('proposal-inject'), false, 'tools.ts 不得注册注入端点')
})
