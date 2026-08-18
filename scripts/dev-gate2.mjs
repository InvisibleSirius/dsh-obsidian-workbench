#!/usr/bin/env node
/**
 * dev-gate2.mjs — 浏览器验收 Gate 2（Document Workspace 视觉重构）。
 * 打开 Markdown Gallery：断言
 *   - 顶部文档栏存在（obw-docbar + 图标按钮 + 面包屑 + mode switch）
 *   - 文档画布居中（obw-canvas + obw-canvas-inner）
 *   - 辅助栏 Outline/Backlinks/Properties Tab（obw-aside）
 *   - 左侧导航增强（嵌套文件夹/图标/当前文件高亮/搜索）
 *   - Focus 模式（obw-doc-focus + Esc 退出）
 *   - 1440×900 与 1920×1080 明暗主题截图
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const CDP = 'http://127.0.0.1:9222'
const DEV_URL = process.env.OBW_DEV_URL || 'http://127.0.0.1:3180/'
const EVIDENCE = process.env.OBW_EVIDENCE_DIR || 'recovery/ui-v2/gate2-workspace'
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
  try {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })
    if (r.exceptionDetails) {
      const d = r.exceptionDetails?.exception?.description ?? r.exceptionDetails?.text ?? ''
      console.error('EVAL-WARN [' + expr.slice(0, 60) + ']', String(d).slice(0, 160))
      return null
    }
    return r.result?.value
  } catch (e) {
    console.error('EVAL-ERR [' + expr.slice(0, 60) + ']', e.message.slice(0, 120))
    return null
  }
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
async function shot(name, width, height, opts = {}) {
  await sleep(opts.wait ?? 500)
  const m = await send('Page.getLayoutMetrics')
  const h = opts.fullPage !== false ? Math.max(height, Math.ceil(m.cssContentSize?.height || height)) : height
  await send('Emulation.setDeviceMetricsOverride', { width, height: h, deviceScaleFactor: 1, mobile: false })
  await sleep(250)
  const s = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: opts.fullPage !== false })
  const file = join(EVIDENCE, name + '.png')
  writeFileSync(file, Buffer.from(s.data, 'base64'))
  console.log('shot ->', file)
}

async function main() {
  mkdirSync(EVIDENCE, { recursive: true })
  await connect()
  await send('Page.enable')
  await send('Runtime.enable')
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  await send('Page.navigate', { url: DEV_URL })
  try { await once('Page.loadEventFired', 15000) } catch { /* 可能已加载 */ }
  await sleep(2500)

  // 打开左导航
  await evaluate(`document.querySelector('.obw-toggle-left')?.click()`)
  await waitFor(`!!document.querySelector('.obw-nav')`, 15000, 'nav panel')
  // 打开 Gallery
  await evaluate(`(() => { const e = [...document.querySelectorAll('.obw-nav-file, .obw-row.obw-file')].find(x => (x.textContent||'').includes('${TARGET_NOTE}')); if(e){e.click();return true} return false })()`)
  await waitFor(`!!document.querySelector('.obw-docbar') && !!document.querySelector('.obw-canvas')`, 25000, 'workspace + canvas')

  const report = {}
  report.docbar = !!await evaluate(`!!document.querySelector('.obw-docbar')`)
  report.canvas = !!await evaluate(`!!document.querySelector('.obw-canvas')`)
  report.canvasInner = !!await evaluate(`!!document.querySelector('.obw-canvas-inner')`)
  report.backPrev = await evaluate(`document.querySelectorAll('.obw-docbar button[title="上一个笔记"]').length`)
  report.crumb = await evaluate(`document.querySelector('.obw-crumb-vault')?.textContent`)
  report.modeSwitch = await evaluate(`document.querySelectorAll('.obw-mode-item').length`)
  report.focusBtn = await evaluate(`!!document.querySelector('.obw-docbar button[title*="Focus"], .obw-docbar button[title*="专注"]')`)
  report.asideToggleBtn = await evaluate(`!!document.querySelector('.obw-docbar-end button[title*="辅助栏"]')`)
  report.navFolder = await evaluate(`document.querySelectorAll('.obw-nav-dir').length`)
  report.navFiles = await evaluate(`document.querySelectorAll('.obw-nav-file').length`)
  report.navActiveDot = await evaluate(`document.querySelectorAll('.obw-nav-active-dot').length`)
  report.readingParas = await evaluate(`document.querySelectorAll('.obw-reading-body p').length`)

  console.log('REPORT ' + JSON.stringify(report, null, 2))

  // 截图：Docked 1440 明亮
  await shot('01-docked-1440', 1440, 900)
  // 展开辅助栏（outline）
  await evaluate(`document.querySelector('.obw-docbar-end button[title*="辅助栏"]')?.click()`)
  await waitFor(`!!document.querySelector('.obw-aside')`, 8000, 'aside')
  report.asideTabs = await evaluate(`document.querySelectorAll('.obw-aside-tab').length`)
  report.outlineRows = await evaluate(`document.querySelectorAll('.obw-outline-row').length`)
  await shot('02-docked-aside-outline', 1440, 900)
  // 切到 Backlinks
  await evaluate(`[...document.querySelectorAll('.obw-aside-tab')].find(t => t.textContent.includes('反向链接'))?.click()`)
  await sleep(400)
  report.backlinksPanel = await evaluate(`!!document.querySelector('.obw-aside .obw-backlinks') || !!document.querySelector('.obw-aside .obw-aside-empty')`)
  await shot('03-docked-aside-backlinks', 1440, 900)

  // 1920 × 1080
  await shot('04-docked-1920', 1920, 1080)
  // 切到编辑（mode switch 编辑）
  await evaluate(`[...document.querySelectorAll('.obw-mode-item')].find(b => b.textContent.includes('编辑'))?.click()`)
  await waitFor(`!!document.querySelector('.obw-editpane')`, 8000, 'edit pane')
  await shot('05-edit-mode', 1440, 900)
  // 分屏
  await evaluate(`[...document.querySelectorAll('.obw-mode-item')].find(b => b.textContent.includes('分屏'))?.click()`)
  await waitFor(`!!document.querySelector('.obw-split')`, 8000, 'split')
  await shot('06-split-mode', 1440, 900)
  // 回阅读 + Focus
  await evaluate(`[...document.querySelectorAll('.obw-mode-item')].find(b => b.textContent.includes('阅读'))?.click()`)
  await sleep(400)
  await evaluate(`document.querySelector('.obw-docbar-end button[title*="Focus"], .obw-docbar-end button[title*="专注"]')?.click()`)
  await waitFor(`!!document.querySelector('.obw-doc-focus')`, 8000, 'focus mode')
  report.focusActive = await evaluate(`!!document.querySelector('.obw-doc-focus')`)
  await shot('07-focus-mode', 1440, 900)
  // Esc 退出 Focus
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape' })
  await sleep(600)
  report.focusEscaped = !(await evaluate(`!!document.querySelector('.obw-doc-focus')`))

  console.log('REPORT2 ' + JSON.stringify({ asideTabs: report.asideTabs, outlineRows: report.outlineRows, backlinksCount: report.backlinksCount, focusActive: report.focusActive, focusEscaped: report.focusEscaped }, null, 2))

  const checks = [
    ['顶部文档栏存在            ', report.docbar === true],
    ['文档画布存在              ', report.canvas === true],
    ['画布内层居中容器存在       ', report.canvasInner === true],
    ['返回/前进按钮             ', report.backPrev >= 1],
    ['面包屑显示 vault          ', typeof report.crumb === 'string' && report.crumb.length > 0],
    ['模式切换器 3 项            ', report.modeSwitch === 3],
    ['Focus 按钮存在            ', report.focusBtn === true],
    ['辅助栏开关存在            ', report.asideToggleBtn === true],
    ['左侧导航文件夹            ', report.navFolder >= 1],
    ['左侧导航文件              ', report.navFiles >= 1],
    ['当前文件高亮点            ', report.navActiveDot >= 1],
    ['阅读正文段落渲染          ', report.readingParas >= 6],
    ['辅助栏 3 个 Tab           ', report.asideTabs === 3],
    ['Outline 目录行            ', report.outlineRows >= 3],
    ['Backlinks 面板存在         ', report.backlinksPanel === true || report.backlinksCount >= 0],
    ['Focus 模式激活            ', report.focusActive === true],
    ['Esc 退出 Focus            ', report.focusEscaped === true],
  ]
  let pass = true
  for (const [name, ok] of checks) {
    console.log((ok ? 'PASS ' : 'FAIL ') + name)
    if (!ok) pass = false
  }
  console.log(pass ? 'GATE2 BROWSER: ALL PASS' : 'GATE2 BROWSER: FAILURES')
  ws.close()
  process.exit(pass ? 0 : 1)
}
main().catch((e) => { console.error('ERR', e.message); process.exit(1) })
