/**
 * Isolated browser smoke for the right-edge collapse affordance and Harness HUD.
 * Enable with OBW_HUD_E2E=1 while obsidian-dev and CDP Chrome are running.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const DEV_URL = process.env.OBW_DEV_URL || 'http://127.0.0.1:3180/'
const CDP_BASE = process.env.OBW_CDP_URL || 'http://127.0.0.1:9222'
const E2E = process.env.OBW_HUD_E2E === '1'
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const EVIDENCE = process.env.OBW_HUD_EVIDENCE_DIR || join(ROOT, 'recovery', 'alpha6', 'hud-browser')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function connect() {
  const targets = await fetch(CDP_BASE + '/json/list').then((response) => response.json())
  const target = targets.find((item) => item.type === 'page' && item.url.startsWith(DEV_URL.replace(/\/$/, '')))
  if (!target) throw new Error('no isolated browser target for ' + DEV_URL)
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject })
  let id = 0
  const pending = new Map()
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data)
    if (!message.id || !pending.has(message.id)) return
    const current = pending.get(message.id)
    pending.delete(message.id)
    if (message.error) current.reject(new Error(message.error.message))
    else current.resolve(message.result)
  }
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const requestId = ++id
    pending.set(requestId, { resolve, reject })
    ws.send(JSON.stringify({ id: requestId, method, params }))
    const timeout = setTimeout(() => {
      if (!pending.has(requestId)) return
      pending.delete(requestId)
      reject(new Error('CDP timeout: ' + method))
    }, 20_000)
    timeout.unref?.()
  })
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text)
    return result.result?.value
  }
  await send('Runtime.enable')
  await send('Page.enable')
  await send('Page.bringToFront')
  return { ws, send, evaluate }
}

async function waitFor(page, expression, timeout = 20_000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (await page.evaluate(expression)) return
    await sleep(200)
  }
  throw new Error('waitFor timeout: ' + expression)
}

async function click(page, selector) {
  return page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.click(); return true })()`)
}

if (!E2E) {
  test('HUD and right-collapse browser smoke (set OBW_HUD_E2E=1 to run)', { skip: 'browser E2E disabled' }, () => {})
} else {
  test('HUD and right-collapse browser smoke', async () => {
    mkdirSync(EVIDENCE, { recursive: true })
    const page = await connect()
    try {
      await page.send('Page.navigate', { url: DEV_URL })
      await waitFor(page, '!!document.querySelector(".obw-hud-launcher") && !!document.querySelector(".obw-toggle-right")')

      if (await page.evaluate('!!document.querySelector(".obw-drawer-right")')) {
        assert.equal(await click(page, '.obw-drawer-collapse-right'), true)
        await waitFor(page, '!document.querySelector(".obw-drawer-right")')
      }
      assert.equal(await click(page, '.obw-toggle-right'), true)
      await waitFor(page, '!!document.querySelector(".obw-drawer-right .obw-drawer-collapse-right")')
      const closeContract = await page.evaluate(`(() => {
        const button = document.querySelector('.obw-drawer-right .obw-drawer-collapse-right')
        const rect = button && button.getBoundingClientRect()
        return button && rect ? { title: button.title, aria: button.getAttribute('aria-label'), width: rect.width, height: rect.height } : null
      })()`)
      assert.equal(closeContract.title, '向右收起笔记栏')
      assert.equal(closeContract.aria, '向右收起笔记栏')
      assert.ok(closeContract.width >= 20 && closeContract.height >= 32)
      assert.equal(await click(page, '.obw-drawer-collapse-right'), true)
      await waitFor(page, '!document.querySelector(".obw-drawer-right")')

      assert.equal(await click(page, '.obw-hud-launcher'), true)
      await waitFor(page, '!!document.querySelector(".obw-hud[data-obw-hud=idle]")')
      const hud = await page.evaluate(`(() => {
        const panel = document.querySelector('.obw-hud')
        const rect = panel.getBoundingClientRect()
        return {
          width: rect.width, height: rect.height,
          overflow: panel.scrollWidth > panel.clientWidth,
          quick: [...panel.querySelectorAll('.obw-hud-quick-btn')].map((item) => item.textContent.trim()),
          options: [...panel.querySelectorAll('.obw-hud-scope-select option')].map((item) => item.textContent.trim()),
          privacy: panel.textContent.includes('只有点击发送后'),
          hotkey: panel.textContent.includes('⌘⇧H'),
        }
      })()`)
      assert.ok(hud.width >= 340 && hud.width <= 430)
      assert.equal(hud.overflow, false)
      assert.deepEqual(hud.quick, ['总结', '解释', '找矛盾', '提取待办'])
      assert.deepEqual(hud.options, ['自动识别', 'Obsidian', '工作台笔记', '不附带'])
      assert.equal(hud.privacy, true)
      assert.equal(hud.hotkey, true)

      const shot = await page.send('Page.captureScreenshot', { format: 'png' })
      writeFileSync(join(EVIDENCE, 'hud-open.png'), Buffer.from(shot.data, 'base64'))
      writeFileSync(join(EVIDENCE, 'contract.json'), JSON.stringify({ at: new Date().toISOString(), url: DEV_URL, closeContract, hud }, null, 2))

      assert.equal(await click(page, '.obw-hud-head-actions button[title="最小化"]'), true)
      await waitFor(page, 'document.querySelector(".obw-hud")?.dataset.obwHud === "minimized"')
      assert.equal(await click(page, '.obw-hud-mini-main'), true)
      await waitFor(page, 'document.querySelector(".obw-hud")?.dataset.obwHud === "idle"')
      // Let the HUD key listener's React effect settle after restoring from
      // minimized state; the real user cannot press both controls in one tick.
      await sleep(250)
      await page.evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, metaKey: true, shiftKey: true, key: 'H', code: 'KeyH' }))`)
      await waitFor(page, '!!document.querySelector(".obw-hud-launcher")')
    } finally {
      page.ws.close()
    }
  })
}
