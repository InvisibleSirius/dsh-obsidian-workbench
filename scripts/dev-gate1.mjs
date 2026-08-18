#!/usr/bin/env node
/**
 * dev-gate1.mjs — 浏览器验收 Gate 1（Markdown v2 高保真渲染）。
 * 打开 3180 上的 Markdown Gallery，断言标准 Markdown/GFM/Obsidian 渲染 + 安全边界，
 * 并截图门禁验收证据。
 * 用法：node scripts/dev-gate1.mjs
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const CDP = 'http://127.0.0.1:9222'
const DEV_URL = process.env.OBW_DEV_URL || 'http://127.0.0.1:3180/'
const EVIDENCE = process.env.OBW_EVIDENCE_DIR || 'recovery/ui-v2/gate1-renderer'
const TARGET_NOTE = 'Markdown Gallery'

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
function once(method, timeout = 20000) {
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
  if (!page) throw new Error('no page target on CDP 9222')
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
  if (r.exceptionDetails) throw new Error('eval: ' + JSON.stringify(r.exceptionDetails?.exception?.description ?? r.exceptionDetails?.text ?? r.exceptionDetails).slice(0, 200))
  return r.result?.value
}

async function shot(name, wait = 600) {
  await sleep(wait)
  const m = await send('Page.getLayoutMetrics')
  const h = Math.max(900, Math.ceil(m.cssContentSize?.height || 900))
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: h, deviceScaleFactor: 1, mobile: false })
  await sleep(250)
  const s = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true })
  const file = join(EVIDENCE, name + '.png')
  writeFileSync(file, Buffer.from(s.data, 'base64'))
  console.log('shot ->', file)
}

async function waitFor(expr, ms = 20000, label = 'condition') {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    const v = await evaluate(expr).catch(() => false)
    if (v) return v
    await sleep(400)
  }
  throw new Error('waitFor timeout: ' + label)
}

async function main() {
  mkdirSync(EVIDENCE, { recursive: true })
  await connect()
  await send('Page.enable')
  await send('Runtime.enable')
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  await send('Page.navigate', { url: DEV_URL })
  try { await once('Page.loadEventFired', 15000) } catch { /* maybe already loaded */ }
  await sleep(2500)

  // 打开左侧导航
  await evaluate(`document.querySelector('.obw-toggle-left')?.click()`)
  await waitFor(`!!document.querySelector('.obw-drawer-left')`, 15000, 'left drawer')
  // 打开 Markdown Gallery
  await evaluate(`(() => {
    const el = [...document.querySelectorAll('.obw-row.obw-file')].find(e => (e.textContent||'').includes('${TARGET_NOTE}'))
    if (el) { el.click(); return true }
    return false
  })()`)
  await waitFor(`!!document.querySelector('.obw-reading-view')`, 25000, 'reading view')

  const report = {}
  report.pCount = await waitFor(`document.querySelectorAll('.obw-reading-body p').length`, 10000, 'paragraphs')
  report.headingCount = await waitFor(`document.querySelectorAll('.obw-heading').length`, 10000, 'headings')
  report.anchoredHeadings = await evaluate(`[...document.querySelectorAll('.obw-heading')].filter(h => h.getAttribute('data-anchor')).length`)
  report.callouts = await evaluate(`document.querySelectorAll('.obw-callout').length`)
  report.calloutTypes = await evaluate(`[...document.querySelectorAll('.obw-callout')].map(c => c.className).join(' | ')`)
  report.wikilinks = await evaluate(`document.querySelectorAll('.obw-link-wikilink').length`)
  report.tags = await evaluate(`document.querySelectorAll('.obw-tag').length`)
  report.codeblocks = await evaluate(`document.querySelectorAll('.obw-codeblock').length`)
  report.codeblockCopy = await evaluate(`document.querySelectorAll('.obw-codeblock-copy').length`)
  report.tableWrap = await evaluate(`document.querySelectorAll('.obw-table-wrap').length`)
  report.properties = await evaluate(`!!document.querySelector('.obw-properties')`)
  report.taskCheckboxes = await evaluate(`document.querySelectorAll('.obw-task-cb input[type=checkbox]').length`)
  report.title = await evaluate(`document.querySelector('.obw-title')?.textContent`)

  // 安全断言
  report.injectedScript = await evaluate(`[...document.querySelectorAll('script')].some(s => s.textContent && s.textContent.includes('window.__pwned'))`)
  report.dangerousHref = await evaluate(`[...document.querySelectorAll('.obw-reading-body a')].some(a => /javascript:|data:text\\/html|file:\\/\\//i.test(a.getAttribute('href')||''))`)
  report.rawImageOnerror = await evaluate(`[...document.querySelectorAll('img')].some(i => (i.getAttribute('onerror')||'').includes('alert'))`)

  console.log('REPORT ' + JSON.stringify(report, null, 2))

  // 截图
  await shot('01-gallery-top', 500)
  // 展开 Properties
  await evaluate(`document.querySelector('.obw-properties-head')?.click()`)
  await shot('02-gallery-properties', 400)
  // 定位 callout 区域
  await shot('03-gallery-full', 400)

  const checks = [
    ['阅读视图出现     ', !!report.title && report.title.length > 0],
    ['连续段落合并 p   ', report.pCount >= 6],
    ['标题层级 >=6    ', report.headingCount >= 6],
    ['标题锚点全覆盖   ', report.anchoredHeadings === report.headingCount],
    ['Callout 渲染>=5 ', report.callouts >= 5],
    ['wikilink 链接    ', report.wikilinks >= 2],
    ['标签 chip       ', report.tags >= 2],
    ['代码块+复制按钮  ', report.codeblocks >= 2 && report.codeblockCopy >= 2],
    ['表格横向容器     ', report.tableWrap >= 1],
    ['frontmatter 属性', report.properties === true],
    ['任务列表 checkbox', report.taskCheckboxes >= 2],
    ['安全：无脚本注入  ', report.injectedScript === false],
    ['安全：无危险 href ', report.dangerousHref === false],
    ['安全：无 onerror  ', report.rawImageOnerror === false],
  ]
  let pass = true
  for (const [name, ok] of checks) {
    console.log((ok ? 'PASS ' : 'FAIL ') + name)
    if (!ok) pass = false
  }
  console.log(pass ? 'GATE1 BROWSER: ALL PASS' : 'GATE1 BROWSER: FAILURES')
  ws.close()
  process.exit(pass ? 0 : 1)
}
main().catch((e) => { console.error('ERR', e.message); process.exit(1) })
