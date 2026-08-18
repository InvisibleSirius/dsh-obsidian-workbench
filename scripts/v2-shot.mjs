#!/usr/bin/env node
/**
 * v2-shot.mjs — Document Workspace V2 开发截图工具（dev-only）。
 * 用法：
 *   CDP_PORT=9222 node scripts/v2-shot.mjs <label> [url] [w] [h]
 *     - 打开/复用当前 PDF target 页面（直接导航到 url）
 *     - 等待 dom 稳定后全页截图到 recovery/ui-v2/<label>.png
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const CDP = `http://127.0.0.1:${process.env.CDP_PORT || 9222}`
const OUT = process.env.V2_SHOT_DIR || 'recovery/ui-v2'
const [label, urlArg, wArg, hArg] = process.argv.slice(2)
const url = urlArg || 'http://127.0.0.1:3180/'
const width = Number(wArg) || 1440
const height = Number(hArg) || 900
const deviceScale = 1

mkdirSync(OUT, { recursive: true })

let ws
let msgId = 0
const pending = new Map()
function send(method, params = {}) {
  const id = ++msgId
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject })
    ws.send(JSON.stringify({ id, method, params }))
    setTimeout(() => { if (pending.has(id)) { pending.delete(id); reject(new Error('timeout ' + method)) } }, 20000)
  })
}
const events = new Map()
function once(method, timeout = 15000) {
  return new Promise((resolve, reject) => {
    const list = events.get(method) ?? []
    list.push(resolve)
    events.set(method, list)
    setTimeout(() => reject(new Error('event timeout ' + method)), timeout)
  })
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)) }

async function connect() {
  const targets = await fetch(CDP + '/json/list').then((r) => r.json())
  const page = targets.find((t) => t.type === 'page')
  if (!page) throw new Error('no page target on CDP')
  ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('ws fail')) })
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
  if (r.exceptionDetails) throw new Error('eval error: ' + JSON.stringify(r.exceptionDetails).slice(0, 300))
  return r.result?.value
}

async function main() {
  await connect()
  await send('Page.enable')
  await send('Runtime.enable')
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: deviceScale, mobile: false })
  await send('Page.navigate', { url })
  await once('Page.loadEventFired', 20000).catch(() => {})
  // 稳定：等网络空闲 + DOM settle
  for (let i = 0; i < 20; i += 1) {
    await sleep(500)
    const ready = await evaluate('document.readyState === "complete" && document.body && document.body.innerText.length > 50').catch(() => false)
    if (ready) break
  }
  await sleep(1200)
  const metrics = await send('Page.getLayoutMetrics')
  const height2 = Math.max(height, Math.ceil(metrics.cssContentSize?.height || height))
  if (height2 !== height) await send('Emulation.setDeviceMetricsOverride', { width, height: height2, deviceScaleFactor: deviceScale, mobile: false })
  await sleep(400)
  const cdpShot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true })
  const file = join(OUT, label + '.png')
  writeFileSync(file, Buffer.from(cdpShot.data, 'base64'))
  const title = await evaluate('document.title')
  console.log('shot -> ' + file + ' | url=' + url + ' | title=' + title)
  ws.close()
}

main().catch((e) => { console.error('ERR ' + e.message); process.exit(1) })
