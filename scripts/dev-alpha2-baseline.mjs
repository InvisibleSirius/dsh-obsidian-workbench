#!/usr/bin/env node
/**
 * alpha.2 baseline capture.
 *
 * This script deliberately uses the existing isolated 3180 page and raw Chrome
 * CDP Input.dispatchMouseEvent for selection reproduction. It never calls
 * Range.addRange() or dispatches a synthetic mouseup to claim a selection.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const CDP_BASE = process.env.OBW_CDP_URL || 'http://127.0.0.1:9222'
const DEV_URL = process.env.OBW_DEV_URL || 'http://127.0.0.1:3180/'
const ROOT = fileURLToPath(new URL('..', import.meta.url))
const HEADER_OUT = process.env.OBW_HEADER_EVIDENCE_DIR || join(ROOT, 'recovery', 'alpha2', 'baseline-header')
const SELECTION_OUT = process.env.OBW_SELECTION_EVIDENCE_DIR || join(ROOT, 'recovery', 'alpha2', 'baseline-selection')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

mkdirSync(HEADER_OUT, { recursive: true })
mkdirSync(SELECTION_OUT, { recursive: true })

let ws
let nextId = 0
const pending = new Map()

function send(method, params = {}) {
  const id = ++nextId
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject, method })
    ws.send(JSON.stringify({ id, method, params }))
    setTimeout(() => {
      if (!pending.has(id)) return
      pending.delete(id)
      reject(new Error('CDP timeout: ' + method))
    }, 20000)
  })
}

async function evaluate(expression) {
  const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (result.exceptionDetails) {
    throw new Error((result.exceptionDetails.exception?.description || result.exceptionDetails.text || 'page evaluation failed') + ' :: ' + expression.slice(0, 180))
  }
  return result.result?.value
}

async function connect() {
  const targets = await fetch(CDP_BASE + '/json/list').then((response) => response.json())
  const target = targets.find((item) => item.type === 'page' && item.url.startsWith(DEV_URL.replace(/\/$/, '')))
  if (!target) throw new Error('no isolated Chrome page target on ' + CDP_BASE + ': ' + DEV_URL)
  ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    ws.onopen = resolve
    ws.onerror = () => reject(new Error('CDP websocket failed'))
  })
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data)
    if (!message.id || !pending.has(message.id)) return
    const request = pending.get(message.id)
    pending.delete(message.id)
    if (message.error) request.reject(new Error(request.method + ': ' + message.error.message))
    else request.resolve(message.result)
  }
  await send('Runtime.enable')
  await send('Page.enable')
  await send('Page.bringToFront')
}

async function waitFor(expression, timeout = 15000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const value = await evaluate(expression)
    if (value) return value
    await sleep(250)
  }
  throw new Error('waitFor timeout: ' + expression.slice(0, 120))
}

async function click(selector) {
  return evaluate(`(() => { const element = document.querySelector(${JSON.stringify(selector)}); if (!element) return false; element.click(); return true })()`)
}

async function openGallery() {
  await send('Page.navigate', { url: DEV_URL })
  await sleep(2200)
  if (!(await evaluate('!!document.querySelector(".obw-toggle-left")'))) {
    await click('button[title^="打开 Obsidian 笔记导航"]')
    await sleep(500)
  }
  await waitFor('!!document.querySelector(".obw-toggle-left")')
  if (!(await evaluate('!!document.querySelector(".obw-drawer-left")'))) {
    await click('.obw-toggle-left')
    await sleep(500)
  }
  await waitFor('!!document.querySelector(".obw-drawer-left")')
  const selectedVault = await evaluate(`(() => {
    const select = document.querySelector('select[title="切换 Vault"]')
    const option = select && [...select.options].find((item) => item.textContent.trim() === 'vault-editor')
    if (!select || !option) return false
    if (select.value !== option.value) {
      select.value = option.value
      select.dispatchEvent(new Event('change', { bubbles: true }))
    }
    return true
  })()`)
  if (!selectedVault) throw new Error('vault-editor selector missing')
  await sleep(1000)
  const opened = await evaluate(`(() => {
    const rows = [...document.querySelectorAll('.obw-nav-file, .obw-row.obw-file')]
    const row = rows.find((element) => (element.getAttribute('title') || '').includes('Markdown Gallery') || (element.textContent || '').includes('Markdown Gallery'))
    if (!row) return false
    row.click()
    return true
  })()`)
  if (!opened) throw new Error('Markdown Gallery row missing')
  await waitFor('!!document.querySelector(".obw-docbar-title") && !!document.querySelector(".obw-reading-body")', 20000)
  await sleep(700)
}

function rectFor(selector) {
  return `(() => {
    const element = document.querySelector(${JSON.stringify(selector)})
    if (!element) return null
    const rect = element.getBoundingClientRect()
    const style = getComputedStyle(element)
    return {
      left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom,
      width: rect.width, height: rect.height,
      clientWidth: element.clientWidth, scrollWidth: element.scrollWidth,
      text: (element.textContent || '').trim(), display: style.display,
      visibility: style.visibility, overflowX: style.overflowX,
    }
  })()`
}

async function captureScreenshot(directory, name) {
  const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  const file = join(directory, name)
  writeFileSync(file, Buffer.from(shot.data, 'base64'))
  return file
}

async function setDockWidth(width) {
  const changed = await evaluate(`(() => {
    const handle = document.querySelector('.obw-doc-resize')
    if (!handle) return null
    const rect = handle.getBoundingClientRect()
    return { x: rect.left + Math.max(1, Math.min(3, rect.width / 2)), y: Math.max(18, rect.top + 100), targetX: innerWidth - ${width} }
  })()`)
  if (!changed) throw new Error('document resize handle missing')
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: changed.x, y: changed.y, button: 'none', buttons: 0 })
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: changed.x, y: changed.y, button: 'left', buttons: 1, clickCount: 1 })
  const steps = 8
  for (let index = 1; index <= steps; index += 1) {
    const x = changed.x + (changed.targetX - changed.x) * (index / steps)
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y: changed.y, button: 'none', buttons: 1 })
  }
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: changed.targetX, y: changed.y, button: 'left', buttons: 0, clickCount: 1 })
  await sleep(300)
  return evaluate(`(() => { const r = document.querySelector('.obw-doc')?.getBoundingClientRect(); return r ? { left:r.left, right:r.right, width:r.width } : null })()`)
}

function intersection(a, b) {
  if (!a || !b) return null
  return Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left))
    * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top))
}

async function headerBaseline() {
  await evaluate(`document.querySelector('.obw-mode-item[aria-label="阅读模式"]')?.click()`)
  await sleep(250)
  const rows = []
  for (const width of [560, 620, 680, 760, 840]) {
    const actual = await setDockWidth(width)
    const geometry = await evaluate(`({
      viewport: { width: innerWidth, height: innerHeight },
      requestedWidth: ${width},
      actualDoc: ${rectFor('.obw-doc')},
      start: ${rectFor('.obw-docbar-start')},
      titleWrap: ${rectFor('.obw-docbar-title-wrap')},
      title: ${rectFor('.obw-docbar-title')},
      center: ${rectFor('.obw-docbar-center')},
      end: ${rectFor('.obw-docbar-end')},
      crumb: ${rectFor('.obw-docbar-crumb')},
      modeLabels: [...document.querySelectorAll('.obw-mode-item .obw-tb-label')].map((el) => ({ text: el.textContent, display: getComputedStyle(el).display, visibility: getComputedStyle(el).visibility })),
      bodyOverflow: document.documentElement.scrollWidth > innerWidth || document.body.scrollWidth > document.body.clientWidth,
    })`)
    const record = {
      width,
      actual,
      geometry,
      titleCenterIntersection: intersection(geometry.title, geometry.center),
      titleEndIntersection: intersection(geometry.title, geometry.end),
      titleReadable: (geometry.titleWrap?.width ?? 0) >= (width >= 680 ? 160 : 80),
    }
    record.screenshot = await captureScreenshot(HEADER_OUT, `header-${width}.png`)
    rows.push(record)
  }
  writeFileSync(join(HEADER_OUT, 'geometry.json'), JSON.stringify({ at: new Date().toISOString(), url: DEV_URL, note: 'Markdown Gallery.md', rows }, null, 2))
  return rows
}

async function textPoint(rootSelector, needle, end = false) {
  return evaluate(`(() => {
    const root = document.querySelector(${JSON.stringify(rootSelector)})
    if (!root) return null
    const wanted = ${JSON.stringify(needle)}
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    const nodes = []
    let node
    while ((node = walker.nextNode())) nodes.push(node)
    let all = ''
    const entries = nodes.map((item) => { const entry = { node: item, start: all.length, text: item.nodeValue || '' }; all += entry.text; return entry })
    const index = all.indexOf(wanted)
    if (index < 0) return null
    const offset = index + (${end ? 'wanted.length - 1' : '0'})
    const entry = entries.find((item) => item.text.length > 0 && offset >= item.start && offset < item.start + item.text.length)
    if (!entry) return null
    const local = Math.max(0, Math.min(entry.text.length - 1, offset - entry.start))
    const range = document.createRange()
    range.setStart(entry.node, local)
    range.setEnd(entry.node, local + 1)
    const rect = [...range.getClientRects()].find((item) => item.width > 0 && item.height > 0) || range.getBoundingClientRect()
    return rect && rect.width + rect.height ? { x: ${end ? 'rect.right - 2' : 'rect.left + 2'}, y: rect.top + rect.height / 2, rect: { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height } } : null
  })()`)
}

async function prepareInstrumentation() {
  return evaluate(`(() => {
    const body = document.querySelector('.obw-reading-body')
    const doc = document.querySelector('.obw-doc')
    if (!body || !doc) return false
    const state = {
      startedAt: performance.now(), selectionChanges: 0, selectionAtMouseUp: [], toolbarMounts: 0,
      toolbarRemovals: 0, toolbarMutations: 0, bodyMutations: 0, frameRects: [],
      bodyNode: body, bodyChildren: [...body.querySelectorAll('*')].slice(0, 12),
    }
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        if (record.target.closest?.('.obw-reading-body') || [...record.addedNodes, ...record.removedNodes].some((node) => node.nodeType === 1 && node.closest?.('.obw-reading-body'))) state.bodyMutations += 1
        for (const node of record.addedNodes) if (node.nodeType === 1 && (node.matches?.('.obw-ai-toolbar') || node.querySelector?.('.obw-ai-toolbar'))) state.toolbarMounts += 1
        for (const node of record.removedNodes) if (node.nodeType === 1 && (node.matches?.('.obw-ai-toolbar') || node.querySelector?.('.obw-ai-toolbar'))) state.toolbarRemovals += 1
        if (record.target.closest?.('.obw-ai-toolbar')) state.toolbarMutations += 1
      }
    })
    observer.observe(doc, { subtree: true, childList: true, attributes: true, attributeFilter: ['style', 'class', 'data-selection-length'] })
    document.addEventListener('selectionchange', () => { state.selectionChanges += 1 }, true)
    document.addEventListener('mouseup', () => {
      const selection = window.getSelection()
      state.selectionAtMouseUp.push({ text: selection?.toString() || '', collapsed: selection?.isCollapsed ?? true })
    }, true)
    window.__obwAlpha2Baseline = state
    window.__obwAlpha2StopInstrumentation = () => { observer.disconnect(); return state }
    return true
  })()`)
}

async function captureToolbarFrames() {
  return evaluate(`new Promise((resolve) => {
    const frames = []
    let count = 0
    const tick = () => {
      const element = document.querySelector('.obw-ai-toolbar')
      if (element) { const r = element.getBoundingClientRect(); frames.push({ top:r.top, left:r.left, right:r.right, bottom:r.bottom, width:r.width, height:r.height }) }
      count += 1
      if (count >= 10) resolve(frames)
      else requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })`)
}

async function dragSelection(startText, endText, reverse = false, options = {}) {
  await evaluate(`document.querySelector('.obw-ai-toolbar')?.remove(); window.getSelection()?.removeAllRanges(); document.querySelector('.obw-canvas')?.scrollTo(0, ${options.scrollTop ?? 0})`)
  await sleep(180)
  const start = await textPoint('.obw-reading-body', startText, false)
  const end = await textPoint('.obw-reading-body', endText, true)
  if (!start || !end) throw new Error('unable to locate selection endpoints: ' + startText + ' / ' + endText)
  const first = reverse ? end : start
  const last = reverse ? start : end
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: first.x, y: first.y, button: 'none', buttons: 0 })
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: first.x, y: first.y, button: 'left', buttons: 1, clickCount: 1, pointerType: 'mouse' })
  const steps = 14
  for (let index = 1; index <= steps; index += 1) {
    const t = index / steps
    const x = first.x + (last.x - first.x) * t
    const y = first.y + (last.y - first.y) * t
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'left', buttons: 1, pointerType: 'mouse' })
    if (options.autoScroll && index > steps - 5) await sleep(70)
  }
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: last.x, y: last.y, button: 'left', buttons: 0, clickCount: 1, pointerType: 'mouse' })
  await sleep(200)
  const frames = await captureToolbarFrames()
  const result = await evaluate(`(() => {
    const selection = window.getSelection()
    const range = selection && selection.rangeCount ? selection.getRangeAt(0) : null
    const toolbar = document.querySelector('.obw-ai-toolbar')
    const body = document.querySelector('.obw-reading-body')
    const before = window.__obwAlpha2Baseline
    return {
      text: selection?.toString() || '', collapsed: selection?.isCollapsed ?? true,
      scrollTop: document.querySelector('.obw-canvas')?.scrollTop ?? null,
      toolbar: toolbar ? (() => { const r = toolbar.getBoundingClientRect(); return { left:r.left, top:r.top, right:r.right, bottom:r.bottom, width:r.width, height:r.height, source: toolbar.dataset.selectionSource } })() : null,
      bodyNodeStable: !!before && before.bodyNode === body,
      bodyChildrenStable: !!before && before.bodyChildren.every((node) => node.isConnected && body.contains(node)),
      selectionChanges: before?.selectionChanges ?? null,
      selectionAtMouseUp: before?.selectionAtMouseUp ?? [],
      toolbarMounts: before?.toolbarMounts ?? null,
      toolbarRemovals: before?.toolbarRemovals ?? null,
      toolbarMutations: before?.toolbarMutations ?? null,
      bodyMutations: before?.bodyMutations ?? null,
    }
  })()`)
  result.frames = frames
  result.maxFrameJitter = frames.length > 1 ? Math.max(...frames.map((frame) => frame.left)) - Math.min(...frames.map((frame) => frame.left)) : 0
  result.maxTopJitter = frames.length > 1 ? Math.max(...frames.map((frame) => frame.top)) - Math.min(...frames.map((frame) => frame.top)) : 0
  return result
}

async function selectionBaseline() {
  await evaluate(`document.querySelector('.obw-mode-item[aria-label="阅读模式"]')?.click()`)
  await sleep(350)
  await evaluate('document.querySelector(".obw-canvas")?.scrollTo(0, 0)')
  await sleep(250)
  const scenarios = [
    { name: 'single-forward', start: '这是一篇覆盖 Document Workspace V2', end: '渲染总览笔记。', reverse: false },
    { name: 'single-reverse', start: '这是一篇覆盖 Document Workspace V2', end: '渲染总览笔记。', reverse: true },
    { name: 'three-lines', start: '这是一篇覆盖 Document Workspace V2', end: '以下连续行同理：', reverse: false },
    { name: 'ten-lines', start: '这是一篇覆盖 Document Workspace V2', end: '产生硬换行', reverse: false },
    { name: 'top-near', start: '这是一篇覆盖 Document Workspace V2', end: '渲染总览笔记。', reverse: false, scrollTop: 0 },
    { name: 'bottom-near', start: '产生硬换行', end: '这是一篇覆盖 Document Workspace V2', reverse: true, scrollTop: 220 },
    { name: 'auto-scroll', start: '这是一篇覆盖 Document Workspace V2', end: '这是下一段，前面有空行', reverse: false, scrollTop: 0, autoScroll: true },
  ]
  const records = []
  for (const [index, scenario] of scenarios.entries()) {
    if (index > 0) {
      await openGallery()
      await evaluate(`document.querySelector('.obw-mode-item[aria-label="阅读模式"]')?.click()`)
      await sleep(350)
    }
    await prepareInstrumentation()
    const result = await dragSelection(scenario.start, scenario.end, scenario.reverse, scenario)
    result.screenshot = await captureScreenshot(SELECTION_OUT, `selection-${scenario.name}.png`)
    records.push({ ...scenario, result })
    await evaluate('window.__obwAlpha2StopInstrumentation?.(); true')
    writeFileSync(join(SELECTION_OUT, 'selection.partial.json'), JSON.stringify({ at: new Date().toISOString(), url: DEV_URL, input: 'Chrome CDP Input.dispatchMouseEvent', records }, null, 2))
  }
  await evaluate('document.querySelector(".obw-ai-toolbar")?.remove()')
  writeFileSync(join(SELECTION_OUT, 'selection.json'), JSON.stringify({ at: new Date().toISOString(), url: DEV_URL, note: 'Markdown Gallery.md', input: 'Chrome CDP Input.dispatchMouseEvent', records }, null, 2))
  return records
}

await connect()
try {
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  await openGallery()
  const header = await headerBaseline()
  const selection = await selectionBaseline()
  console.log(JSON.stringify({ header, selection }, null, 2))
} finally {
  try { ws.close() } catch { /* ignore */ }
}
