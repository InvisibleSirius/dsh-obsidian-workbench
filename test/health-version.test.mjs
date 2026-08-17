/**
 * Health 版本契约（v1.0.0-rc.1 修复）：
 * /obsidian-workbench/health 的 version 必须与 package.json.version 一致，
 * 不得再硬编码历史版本（0.1.0 曾在 1.0.0-rc.0 发布后仍返回旧值）。
 * 运行前提：npm run build 已生成 lib/*。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PLUGIN_VERSION } from '../lib/version.js'
import { registerWebRoutes } from '../lib/vault/web.js'
import { VaultService } from '../lib/vault/service.js'
import { ContextBus } from '../lib/vault/context-bus.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))

test('PLUGIN_VERSION 与 package.json.version 一致', () => {
  assert.equal(PLUGIN_VERSION, pkg.version)
})

test('/obsidian-workbench/health 返回 version === package.json.version', async () => {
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
  const service = new VaultService({
    config: {
      get() {
        return {
          vaults: [],
          activeVaultId: '',
          writeMode: 'ask',
          maxFileBytes: 1024,
          maxContextChars: 100,
          excludeDirs: [],
          excludePatterns: [],
          backupEnabled: false,
          watchEnabled: false,
          maxSearchResults: 50,
        }
      },
      async update() {},
      watch() { return () => {} },
      replace() { throw new Error('unused') },
    },
    approval: { async request() { return 'rejected' } },
  })
  registerWebRoutes(scope, service, new ContextBus())
  const handler = routes.get('/obsidian-workbench/health')
  assert.ok(handler, 'health 路由已注册')

  const res = await new Promise((resolve) => {
    const out = {
      status: 0,
      payload: '',
      writeHead(status) { this.status = status },
      end(data) { this.payload = data; resolve(this) },
    }
    const req = { method: 'GET', url: '', headers: {}, on() {}, destroy() {} }
    void Promise.resolve(handler(req, out))
  })
  assert.equal(res.status, 200)
  const body = JSON.parse(res.payload)
  assert.equal(body.ok, true)
  assert.equal(body.version, pkg.version, `health version=${body.version} 与 package.json ${pkg.version} 不一致`)
  assert.notEqual(body.version, '0.1.0', 'health 不得返回历史硬编码版本')
})
