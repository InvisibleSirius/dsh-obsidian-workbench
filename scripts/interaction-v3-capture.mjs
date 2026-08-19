#!/usr/bin/env node
/** Capture isolated 3180 Interaction V3 evidence and DOM geometry. */
import { mkdirSync, writeFileSync } from 'node:fs'

const CDP_BASE = process.env.OBW_CDP_URL || 'http://127.0.0.1:9222'
const DEV_URL = process.env.OBW_DEV_URL || 'http://127.0.0.1:3180/'
const OUT = process.env.OBW_CAPTURE_DIR || 'recovery/interaction-v3/gate1-layout'
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
mkdirSync(OUT, { recursive: true })

let ws
let id = 0
const pending = new Map()
function send(method, params = {}) {
  const requestId = ++id
  return new Promise((resolve, reject) => {
    pending.set(requestId, { resolve, reject })
    ws.send(JSON.stringify({ id: requestId, method, params }))
    setTimeout(() => {
      if (!pending.has(requestId)) return
      pending.delete(requestId)
      reject(new Error('CDP timeout: ' + method))
    }, 20000)
  })
}
async function evaluate(expression) {
  const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text)
  return result.result?.value
}
async function click(expression) {
  return evaluate(`(() => { const element = ${expression}; if (!element) return false; element.click(); return true })()`)
}
async function setViewport(width, height) {
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
  await sleep(250)
}
async function setMode(label) {
  const ok = await click(`([...document.querySelectorAll('.obw-mode-item')].find(element => element.textContent.trim() === ${JSON.stringify(label)}))`)
  if (!ok) throw new Error('mode not found: ' + label)
  await sleep(120)
}
async function setLines(count) {
  const value = Array.from({ length: count }, (_, index) => `Interaction V3 输入第 ${index + 1} 行`).join('\n')
  await evaluate(`(() => { const input = document.querySelector('textarea:enabled'); if (!input) return false; input.focus(); const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; setter.call(input, ${JSON.stringify(value)}); input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: null })); return true })()`)
  await sleep(100)
}
async function setLeft(open) {
  const selector = open ? '.obw-toggle-left' : '.obw-drawer-left .obw-nav-head button[title="关闭导航"]'
  const present = await evaluate('!!document.querySelector(".obw-drawer-left")')
  if (present === open) return
  await click(`document.querySelector(${JSON.stringify(selector)})`)
  await sleep(220)
}
function rect(selector) {
  return `(() => { const element = document.querySelector(${JSON.stringify(selector)}); if (!element) return null; const value = element.getBoundingClientRect(); return { left:value.left, top:value.top, right:value.right, bottom:value.bottom, width:value.width, height:value.height } })()`
}
async function capture(name, width, height) {
  await setViewport(width, height)
  const screenshot = await send('Page.captureScreenshot', { format: 'png' })
  writeFileSync(`${OUT}/${name}.png`, Buffer.from(screenshot.data, 'base64'))
  const geometry = await evaluate(`({ viewport:{width:innerWidth,height:innerHeight}, left:${rect('.obw-drawer-left')}, conversation:${rect('[data-conversation-scroll]')}, composer:${rect('[data-composer-seat]')}, document:${rect('.obw-drawer-right')}, outline:${rect('.obw-aside')}, proposal:${rect('.obw-proposals')}, horizontalOverflow:document.documentElement.scrollWidth > innerWidth, frameData:(() => { const frame = document.querySelector('[data-shell-overlay]')?.parentElement; return frame ? { bridge:frame.hasAttribute('data-obw-layout-bridge'), state:frame.dataset.obwLayoutState, mobile:frame.dataset.obwMobileView } : null })() })`)
  return { name, geometry }
}

const target = (await fetch(CDP_BASE + '/json/list').then(response => response.json())).find(item => item.type === 'page')
if (!target) throw new Error('no CDP page target')
ws = new WebSocket(target.webSocketDebuggerUrl)
await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject })
ws.onmessage = event => {
  const message = JSON.parse(event.data)
  if (!message.id || !pending.has(message.id)) return
  const request = pending.get(message.id)
  pending.delete(message.id)
  if (message.error) request.reject(new Error(message.error.message))
  else request.resolve(message.result)
}
await send('Runtime.enable')
await send('Page.enable')
await send('Page.navigate', { url: DEV_URL })
await sleep(2400)
if (!(await evaluate('!!document.querySelector(".obw-drawer-left")'))) await click('document.querySelector(".obw-toggle-left")')
await sleep(350)
await evaluate(`(() => { const select = document.querySelector('select[title="切换 Vault"]'); const option = select && [...select.options].find(item => item.textContent.trim() === 'vault-editor'); if (!select || !option) return false; if (select.value !== option.value) { select.value = option.value; select.dispatchEvent(new Event('change', { bubbles:true })) }; return true })()`)
await sleep(1400)
await click('([...document.querySelectorAll(".obw-nav-file")].find(element => (element.textContent || "").includes("合同法")) || document.querySelector(".obw-nav-file"))')
await sleep(1800)
const records = []
await setLines(8)
for (const [width, height] of [[1440, 900], [1680, 950], [1920, 1080]]) {
  await setLeft(true)
  await setMode('阅读')
  records.push(await capture(`${width}x${height}-three-column-reading-8-lines`, width, height))
}
await setViewport(1280, 800)
await setLeft(false)
await setMode('阅读')
records.push(await capture('1280x800-two-column-reading-8-lines', 1280, 800))
await setViewport(1440, 900)
await setLeft(true)
await setMode('编辑')
records.push(await capture('1440x900-two-column-editor-8-lines', 1440, 900))
await setMode('分屏')
records.push(await capture('1440x900-two-column-split-8-lines', 1440, 900))
writeFileSync(`${OUT}/geometry.json`, JSON.stringify({ capturedAt:new Date().toISOString(), records }, null, 2))
console.log(JSON.stringify({ output:OUT, records }, null, 2))
ws.close()
