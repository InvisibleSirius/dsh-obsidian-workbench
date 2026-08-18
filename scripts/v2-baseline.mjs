#!/usr/bin/env node
/**
 * v2-baseline.mjs — 捕获 Document Workspace V2 改造前基线截图。
 * 通过 CDP 操作 3180：打开左导航 → 打开一篇笔记 → 阅读截图 → 编辑截图，
 * 并输出 narrow/1440/1920 三种视口。proposal 面板由外部注入（可选）。
 * 用法：node scripts/v2-baseline.mjs
 */
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const CDP = 'http://127.0.0.1:9222'
const DEV_URL = process.env.OBW_DEV_URL || 'http://127.0.0.1:3180/'
const OUT = 'recovery/ui-v2/baseline'
const NOTE_SELECTOR = '.obw-row.obw-file'

let ws
let msgId = 0
const pending = new Map()
const events = new Map()
function send(method, params = {}) {
  const id = ++msgId
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject })
    ws.send(JSON.stringify({ id, method, params }))
    setTimeout(() => { if (pending.has(id)) { pending.delete(id); reject(new Error('timeout ' + method)) } }, 20000)
  })
}
function once(method, timeout = 15000) {
  return new Promise((resolve, reject) => {
    const list = events.get(method) ?? []
    list.push(resolve); events.set(method, list)
    setTimeout(() => reject(new Error('event timeout ' + method)), timeout)
  })
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function connect() {
  const targets = await fetch(CDP + '/json/list').then((r) => r.json())
  const page = targets.find((t) => t.type === 'page')
  if (!page) throw new Error('no page target')
  ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('ws')) })
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data)
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id); pending.delete(msg.id)
      msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result)
    } else if (msg.method && events.has(msg.method)) {
      const list = events.get(msg.method); events.delete(msg.method)
      const r = list.shift(); if (r) r(msg.params)
    }
  }
}
async function evaluate(expr) {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })
  if (r.exceptionDetails) throw new Error('eval: ' + JSON.stringify(r.exceptionDetails).slice(0, 200))
  return r.result?.value
}
async function clickByExpr(expr) {
  return evaluate('(() => { const el = ' + expr + '; if (!el) return false; el.click(); return true })()')
}

async function shot(name, width, height) {
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
  await sleep(600)
  const m = await send('Page.getLayoutMetrics')
  const fullH = Math.max(height, Math.ceil(m.cssContentSize?.height || height))
  if (fullH !== height) await send('Emulation.setDeviceMetricsOverride', { width, height: fullH, deviceScaleFactor: 1, mobile: false })
  await sleep(300)
  const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true })
  const file = join(OUT, name + '.png')
  writeFileSync(file, Buffer.from(shot.data, 'base64'))
  console.log('shot -> ' + file)
}

async function main() {
  await connect()
  await send('Page.enable')
  await send('Runtime.enable')
  // 打开即导航到 3180
  await send('Page.navigate', { url: DEV_URL })
  await once('Page.loadEventFired', 20000).catch(() => {})
  await sleep(3000)

  // 打开左侧导航
  await clickByExpr(`document.querySelector('.obw-toggle-left')`)
  await sleep(1200)

  // 打开一篇笔记
  await clickByExpr(`[...document.querySelectorAll('.obw-row.obw-file')].find(el => el.textContent.includes('合同法'))`)
  await sleep(2500)

  const title = await evaluate('document.querySelector(".obw-title")?.textContent || ""')
  console.log('opened note:', title)

  // 阅读模式 1440
  await shot('reader-current', 1440, 900)
  // 窄屏 960（当前右抽屉宽度小，视口窄时抽屉几乎占满）
  await shot('narrow-current', 960, 800)

  // 切到编辑模式
  await clickByExpr(`[...document.querySelectorAll('.obw-tab')].find(el => el.textContent.trim() === '编辑')`)
  await sleep(1000)
  await shot('editor-current', 1440, 900)

  console.log('baseline done')
  ws.close()
}
main().catch((e) => { console.error('ERR ' + e.message); process.exit(1) })
