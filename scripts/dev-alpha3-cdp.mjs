#!/usr/bin/env node
/**
 * alpha.3 验收截图（CDP 版，dev-only）：驱动 headless Chrome（9222）打开展示页，
 * 探针读取 DOM 数量 + 计算样式（验证明暗 token 生效），并按元素截图：
 *   recovery/alpha3-evidence/vault-{disconnected,connecting,indexing,connected,error}.png
 *   recovery/alpha3-evidence/callout-{info,warning,tip}-light.png / callout-dark.png / alpha3-{light,dark}.png
 * 边界：不触碰 3080、不连接真实 Vault。
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const EVIDENCE = join(ROOT, 'recovery', 'alpha3-evidence')
const CDP = process.env.OBW_CDP_URL || 'http://127.0.0.1:9222'
const PAGE = 'file://' + join(EVIDENCE, 'showcase.html')
mkdirSync(EVIDENCE, { recursive: true })

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let ws
let id = 0
const pending = new Map()
function send(method, params = {}) {
  const msgId = ++id
  return new Promise((resolve, reject) => {
    pending.set(msgId, { resolve, reject })
    ws.send(JSON.stringify({ id: msgId, method, params }))
    setTimeout(() => {
      if (pending.has(msgId)) { pending.delete(msgId); reject(new Error('CDP timeout: ' + method)) }
    }, 20000)
  })
}
async function evaluate(expression) {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text)
  return r.result?.value
}
async function shot(file, clip) {
  const params = { format: 'png' }
  if (clip && clip.width > 0 && clip.height > 0) params.clip = { ...clip, scale: 1 }
  try {
    const r = await send('Page.captureScreenshot', params)
    writeFileSync(join(EVIDENCE, file), Buffer.from(r.data, 'base64'))
    console.log('saved ' + file + (params.clip ? ' ' + JSON.stringify(params.clip) : ' (full page)'))
  } catch (e) {
    console.error('shot failed ' + file + ': ' + e.message)
  }
}

async function connect() {
  const targets = await fetch(CDP + '/json/list').then((r) => r.json())
  const page = targets.find((t) => t.type === 'page')
  if (!page) throw new Error('no page target on ' + CDP)
  ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    ws.onopen = resolve
    ws.onerror = () => reject(new Error('ws connect failed'))
  })
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data)
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id)
      pending.delete(msg.id)
      if (msg.error) p.reject(new Error(msg.error.message))
      else p.resolve(msg.result)
    }
  }
  await send('Page.enable')
  await send('Runtime.enable')
}

async function rectOf(selector) {
  return evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)})
    if (!el) return null
    el.scrollIntoView({ block: 'center', inline: 'center' })
    const r = el.getBoundingClientRect()
    return { x: Math.max(0, Math.round(r.x)), y: Math.max(0, Math.round(r.y)), width: Math.round(r.width), height: Math.round(r.height) }
  })()`)
}

async function load(theme) {
  await send('Page.navigate', { url: PAGE + '?theme=' + theme })
  await sleep(1200)
  await evaluate(`new Promise((resolve) => { const t0 = Date.now(); (function poll(){ if (document.querySelectorAll('.obw-vault-card').length >= 5) return resolve(true); if (Date.now()-t0 > 8000) return resolve(false); setTimeout(poll, 100) })() })`)
  await sleep(300)
}

async function probe(label) {
  const info = await evaluate(`(() => {
    const cards = [...document.querySelectorAll('.obw-vault-card')].map((el) => el.dataset.obwVaultPhase)
    const callouts = [...document.querySelectorAll('.obw-callout')].map((el) => el.className)
    const cs = (sel, prop) => {
      const el = document.querySelector(sel)
      return el ? getComputedStyle(el)[prop] : null
    }
    return {
      cards, callouts,
      theme: document.documentElement.dataset.theme,
      calloutInfoBg: cs('.obw-callout-info', 'backgroundColor'),
      calloutInfoText: cs('.obw-callout-info .obw-callout-content', 'color'),
      calloutTipBg: cs('.obw-callout-tip', 'backgroundColor'),
      calloutWarnBg: cs('.obw-callout-warning', 'backgroundColor'),
      calloutDangerBg: cs('.obw-callout-danger', 'backgroundColor'),
      calloutSuccessBg: cs('.obw-callout-success', 'backgroundColor'),
      calloutInfoTitle: cs('.obw-callout-info .obw-callout-title', 'color'),
      calloutInfoBorder: cs('.obw-callout-info', 'borderTopColor'),
    }
  })()`)
  console.log('== probe ' + label + ' ==')
  console.log(JSON.stringify(info, null, 1))
  return info
}

await connect()

await load('light')
const light = await probe('light')
if (light.cards.length !== 5 || light.callouts.length < 6) {
  console.error('unexpected render counts — aborting')
  process.exit(1)
}

// Vault 五态元素截图（明色）
for (const phase of ['disconnected', 'connecting', 'indexing', 'connected', 'error']) {
  const r = await rectOf('.obw-vault-card[data-obw-vault-phase="' + phase + '"]')
  await sleep(150)
  await shot('vault-' + phase + '.png', r)
}
// Callout 元素截图（明色）：info / warning / tip
for (const type of ['info', 'warning', 'tip']) {
  const r = await rectOf('.obw-callout-' + type)
  await sleep(150)
  await shot('callout-' + type + '-light.png', r)
}
await shot('alpha3-light.png', null)

await load('dark')
const dark = await probe('dark')
if (dark.calloutInfoBg === light.calloutInfoBg || !dark.calloutInfoBg) {
  console.error('dark/light callout background identical or missing — theme switch not effective')
  process.exit(1)
}
const rInfo = await rectOf('.obw-callout-info')
await sleep(150)
await shot('callout-dark.png', rInfo)
await shot('alpha3-dark.png', null)

console.log('== done ==')
process.exit(0)
