#!/usr/bin/env node
/**
 * alpha.2 native reading-selection regression.
 * Uses only a real isolated Chrome page and CDP input events. It never creates
 * a Range or claims a selection with synthetic mouseup.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const CDP_BASE = process.env.OBW_CDP_URL || 'http://127.0.0.1:9222'
const DEV_URL = process.env.OBW_DEV_URL || 'http://127.0.0.1:3180/'
const ROOT = fileURLToPath(new URL('..', import.meta.url))
const OUT = process.env.OBW_SELECTION_EVIDENCE_DIR || join(ROOT, 'recovery', 'alpha2', 'selection')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
mkdirSync(OUT, { recursive: true })

let ws
let id = 0
const pending = new Map()

function send(method, params = {}) {
  const requestId = ++id
  return new Promise((resolve, reject) => {
    pending.set(requestId, { resolve, reject, method })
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
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text || 'page evaluation failed')
  return result.result?.value
}

async function connect() {
  const targets = await fetch(CDP_BASE + '/json/list').then((response) => response.json())
  const target = targets.find((item) => item.type === 'page' && item.url.startsWith(DEV_URL.replace(/\/$/, '')))
  if (!target) throw new Error('no isolated Chrome page target on ' + CDP_BASE + ': ' + DEV_URL)
  ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject })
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

async function waitFor(expression, timeout = 20000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (await evaluate(expression)) return
    await sleep(180)
  }
  throw new Error('waitFor timeout: ' + expression)
}

async function click(selector) {
  const clicked = await evaluate(`(() => { const element = document.querySelector(${JSON.stringify(selector)}); if (!element) return false; element.click(); return true })()`)
  if (!clicked) throw new Error('missing selector: ' + selector)
}

async function openGallery() {
  await send('Page.navigate', { url: DEV_URL })
  await sleep(500)
  await send('Page.reload', { ignoreCache: true })
  await sleep(2200)
  await waitFor('!!document.querySelector(".obw-toggle-left") || !!document.querySelector("button[title^=\\"打开 Obsidian 笔记导航\\"]")')
  if (!(await evaluate('!!document.querySelector(".obw-toggle-left")'))) {
    await click('button[title^="打开 Obsidian 笔记导航"]')
    await sleep(450)
  }
  await waitFor('!!document.querySelector(".obw-toggle-left")')
  if (!(await evaluate('!!document.querySelector(".obw-drawer-left")'))) {
    await click('.obw-toggle-left')
    await sleep(450)
  }
  await waitFor('!!document.querySelector(".obw-drawer-left")')
  const vault = await evaluate(`(() => {
    const select = document.querySelector('select[title="切换 Vault"]')
    const option = select && [...select.options].find((item) => item.textContent.trim() === 'vault-editor')
    if (!select || !option) return false
    if (select.value !== option.value) { select.value = option.value; select.dispatchEvent(new Event('change', { bubbles: true })) }
    return true
  })()`)
  if (!vault) throw new Error('vault-editor selector missing')
  await sleep(900)
  await waitFor('!!document.querySelector(".obw-nav-file, .obw-row.obw-file")', 20000)
  const opened = await evaluate(`(() => {
    const row = [...document.querySelectorAll('.obw-nav-file, .obw-row.obw-file')].find((element) => (element.textContent || '').includes('Markdown Gallery'))
    if (!row) return false
    row.click()
    return true
  })()`)
  if (!opened) throw new Error('Markdown Gallery row missing')
  await waitFor('!!document.querySelector(".obw-docbar") && !!document.querySelector(".obw-mode-item[aria-label=\\"阅读模式\\"]")')
  await evaluate('document.querySelector(".obw-mode-item[aria-label=\\"阅读模式\\"]")?.click()')
  await waitFor('!!document.querySelector(".obw-reading-body") && !!document.querySelector(".obw-canvas") && (document.querySelector(".obw-reading-body")?.textContent || "").includes("这是一篇覆盖 Document Workspace V2")')
  await sleep(600)
}

async function textPoint(rootSelector, needle, end = false) {
  return evaluate(`(() => {
    const root = document.querySelector(${JSON.stringify(rootSelector)})
    if (!root) return null
    const wanted = ${JSON.stringify(needle)}
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    const entries = []
    let node, all = ''
    while ((node = walker.nextNode())) { const text = node.nodeValue || ''; entries.push({ node, start: all.length, text }); all += text }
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
    return rect && rect.width + rect.height ? { x: ${end ? 'rect.right - 2' : 'rect.left + 2'}, y: rect.top + rect.height / 2, rect: { left:rect.left, right:rect.right, top:rect.top, bottom:rect.bottom, width:rect.width, height:rect.height } } : null
  })()`)
}

async function realEscape() {
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape' })
  await sleep(160)
}

async function closeExistingToolbar() {
  await realEscape()
  if (await evaluate('!!document.querySelector(".obw-ai-toolbar")')) {
    const point = await textPoint('.obw-reading-body', '这是一篇覆盖 Document Workspace V2', false)
    if (point) {
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y, button: 'none', buttons: 0, pointerType: 'mouse' })
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', buttons: 1, clickCount: 1, pointerType: 'mouse' })
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x, y: point.y, button: 'left', buttons: 0, clickCount: 1, pointerType: 'mouse' })
      await sleep(160)
    }
  }
  if (await evaluate('!!document.querySelector(".obw-ai-toolbar")')) throw new Error('toolbar did not close before scenario')
}

async function instrument() {
  const ready = await evaluate(`(() => {
    const body = document.querySelector('.obw-reading-body')
    const doc = document.querySelector('.obw-doc')
    const canvas = document.querySelector('.obw-canvas')
    if (!body || !doc || !canvas) return false
    const state = {
      startedAt: performance.now(), selectionChanges: 0, selectionAtMouseUp: [],
      toolbarAdds: [], toolbarRemoves: [], toolbarAttr: [], bodyMutations: 0,
      bodyNode: body, bodyChildren: [...body.querySelectorAll('*')].slice(0, 16),
      selectionEvents: [],
    }
    const snapshotSelection = () => { const selection = window.getSelection(); return { text: selection?.toString() || '', collapsed: selection?.isCollapsed ?? true, insideCanvas: !!selection?.anchorNode && canvas.contains(selection.anchorNode) } }
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        const added = [...record.addedNodes].filter((node) => node.nodeType === 1 && (node.matches?.('.obw-ai-toolbar') || node.querySelector?.('.obw-ai-toolbar')))
        const removed = [...record.removedNodes].filter((node) => node.nodeType === 1 && (node.matches?.('.obw-ai-toolbar') || node.querySelector?.('.obw-ai-toolbar')))
        for (const node of added) state.toolbarAdds.push({ at: performance.now() - state.startedAt, selection: snapshotSelection(), source: node.querySelector?.('.obw-ai-toolbar')?.dataset.selectionSource || node.dataset?.selectionSource || null })
        for (const node of removed) state.toolbarRemoves.push({ at: performance.now() - state.startedAt, selection: snapshotSelection() })
        if (record.target.closest?.('.obw-reading-body') || [...record.addedNodes, ...record.removedNodes].some((node) => node.nodeType === 1 && node.closest?.('.obw-reading-body'))) state.bodyMutations += 1
        if (record.target.closest?.('.obw-ai-toolbar') && record.type === 'attributes') state.toolbarAttr.push({ at: performance.now() - state.startedAt, attribute: record.attributeName })
      }
    })
    observer.observe(doc, { subtree: true, childList: true, attributes: true, attributeFilter: ['style', 'class', 'data-selection-source', 'data-selection-length'] })
    const onSelection = () => { state.selectionChanges += 1; state.selectionEvents.push({ at: performance.now() - state.startedAt, ...snapshotSelection() }) }
    const onMouseUp = () => state.selectionAtMouseUp.push({ at: performance.now() - state.startedAt, ...snapshotSelection() })
    document.addEventListener('selectionchange', onSelection, true)
    document.addEventListener('mouseup', onMouseUp, true)
    state.stop = () => { observer.disconnect(); document.removeEventListener('selectionchange', onSelection, true); document.removeEventListener('mouseup', onMouseUp, true); return state }
    window.__obwAlpha2Selection = state
    window.__obwAlpha2StopSelection = () => { const result = state.stop(); delete window.__obwAlpha2Selection; delete window.__obwAlpha2StopSelection; return result }
    return true
  })()`)
  if (!ready) throw new Error('selection instrumentation target missing')
}

async function dragScenario(scenario) {
  await evaluate(`document.querySelector('.obw-canvas')?.scrollTo(0, ${scenario.scrollTop ?? 0})`)
  await sleep(180)
  const start = await textPoint('.obw-reading-body', scenario.start, false)
  const end = await textPoint('.obw-reading-body', scenario.end, true)
  if (!start || !end) throw new Error('selection endpoints missing: ' + scenario.name)
  const first = scenario.reverse ? end : start
  const last = scenario.reverse ? start : end
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: first.x, y: first.y, button: 'none', buttons: 0, pointerType: 'mouse' })
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: first.x, y: first.y, button: 'left', buttons: 1, clickCount: 1, pointerType: 'mouse' })
  const duringDrag = []
  for (let index = 1; index <= 16; index += 1) {
    const t = index / 16
    const x = first.x + (last.x - first.x) * t
    const y = first.y + (last.y - first.y) * t
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'left', buttons: 1, pointerType: 'mouse' })
    if (index === 1 || index === 8 || index === 16) duringDrag.push(await evaluate('!!document.querySelector(".obw-ai-toolbar")'))
    if (scenario.autoScroll && index > 11) await sleep(75)
  }
  const toolbarBeforeRelease = await evaluate('!!document.querySelector(".obw-ai-toolbar")')
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: last.x, y: last.y, button: 'left', buttons: 0, clickCount: 1, pointerType: 'mouse' })
  await sleep(240)
  const frames = await evaluate(`new Promise((resolve) => {
    const frames = []; let count = 0
    const tick = () => { const element = document.querySelector('.obw-ai-toolbar'); if (element) { const r = element.getBoundingClientRect(); frames.push({ top:r.top, left:r.left, right:r.right, bottom:r.bottom, width:r.width, height:r.height }) }; if (++count >= 12) resolve(frames); else requestAnimationFrame(tick) }
    requestAnimationFrame(tick)
  })`)
  await sleep(40)
  const result = await evaluate(`(() => {
    const selection = window.getSelection()
    const toolbar = document.querySelector('.obw-ai-toolbar')
    const body = document.querySelector('.obw-reading-body')
    const state = window.__obwAlpha2Selection
    const frame = toolbar ? toolbar.getBoundingClientRect() : null
    const stop = window.__obwAlpha2StopSelection?.()
    return {
      text: selection?.toString() || '', collapsed: selection?.isCollapsed ?? true,
      toolbar: frame ? { left:frame.left, top:frame.top, right:frame.right, bottom:frame.bottom, width:frame.width, height:frame.height, source:toolbar.dataset.selectionSource } : null,
      bodyNodeStable: !!state && state.bodyNode === body,
      bodyChildrenStable: !!state && state.bodyChildren.every((node) => node.isConnected && body.contains(node)),
      bodyMutations: stop?.bodyMutations ?? null, selectionChanges: stop?.selectionChanges ?? null,
      selectionAtMouseUp: stop?.selectionAtMouseUp ?? [], selectionEvents: stop?.selectionEvents ?? [],
      toolbarAdds: stop?.toolbarAdds ?? [], toolbarRemoves: stop?.toolbarRemoves ?? [], toolbarAttr: stop?.toolbarAttr ?? [],
    }
  })()`)
  result.frames = frames
  result.toolbarDuringDrag = duringDrag
  result.toolbarBeforeRelease = toolbarBeforeRelease
  result.maxFrameJitter = frames.length > 1 ? Math.max(...frames.map((item) => item.left)) - Math.min(...frames.map((item) => item.left)) : 0
  result.maxTopJitter = frames.length > 1 ? Math.max(...frames.map((item) => item.top)) - Math.min(...frames.map((item) => item.top)) : 0
  return result
}

async function capture(name) {
  const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  const file = join(OUT, name + '.png')
  writeFileSync(file, Buffer.from(shot.data, 'base64'))
  return file
}

async function run() {
  await connect()
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  const allScenarios = [
    { name: 'single-forward', start: '这是一篇覆盖 Document Workspace V2', end: '渲染总览笔记。' },
    { name: 'single-reverse', start: '这是一篇覆盖 Document Workspace V2', end: '渲染总览笔记。', reverse: true },
    { name: 'three-lines', start: '这是一篇覆盖 Document Workspace V2', end: '以下连续行同理：' },
    { name: 'ten-lines', start: '这是一篇覆盖 Document Workspace V2', end: '产生硬换行' },
    { name: 'cross-paragraph', start: '这是一段连续的中文段落', end: '这是下一段，前面有空行' },
    { name: 'bottom-near', start: '第一条脚注内容：高保真渲染。', end: '第二条脚注内容：Obsidian Gallery 测试。', scrollTop: 999999 },
    { name: 'auto-scroll', start: '这是一篇覆盖 Document Workspace V2', end: '这是下一段，前面有空行', autoScroll: true },
  ]
  const scenarios = process.env.OBW_SELECTION_ACTIONS_ONLY === '1'
    ? []
    : process.env.OBW_SELECTION_ONE === '1' ? allScenarios.slice(0, 1) : allScenarios
  const records = []
  for (const scenario of scenarios) {
    await openGallery()
    await closeExistingToolbar()
    await instrument()
    const result = await dragScenario(scenario)
    result.screenshot = await capture('selection-' + scenario.name)
    records.push({ ...scenario, result })
    writeFileSync(join(OUT, 'selection.partial.json'), JSON.stringify({ at: new Date().toISOString(), url: DEV_URL, records }, null, 2))
    if (result.toolbarDuringDrag.some(Boolean) || result.toolbarBeforeRelease) throw new Error(scenario.name + ': toolbar appeared before pointerup')
    if (result.collapsed || !result.text) throw new Error(scenario.name + ': native selection was lost')
    if (!result.toolbar) throw new Error(scenario.name + ': toolbar did not commit')
    if (!result.bodyNodeStable || !result.bodyChildrenStable || result.bodyMutations !== 0) throw new Error(scenario.name + ': reading DOM identity changed')
    if (result.maxFrameJitter > 1.5 || result.maxTopJitter > 1.5) throw new Error(scenario.name + ': toolbar jitter exceeded epsilon')
  }

  let askResult = null
  let rewriteResult = null
  if (process.env.OBW_SELECTION_DISMISS_ONLY !== '1') {
  console.error('actions: prepare ask')
  await openGallery()
  await closeExistingToolbar()
  await instrument()
  askResult = await dragScenario({ name: 'ask-action', start: '这是一篇覆盖 Document Workspace V2', end: '渲染总览笔记。' })
  console.error('actions: ask selection committed')
  const askButton = await evaluate('document.querySelector(".obw-ai-toolbar [data-ai-operation=\\"询问\\"]")?.getBoundingClientRect().toJSON() || null')
  if (!askButton) throw new Error('ask action button missing')
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: askButton.x + askButton.width / 2, y: askButton.y + askButton.height / 2, button: 'none', buttons: 0, pointerType: 'mouse' })
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: askButton.x + askButton.width / 2, y: askButton.y + askButton.height / 2, button: 'left', buttons: 1, clickCount: 1, pointerType: 'mouse' })
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: askButton.x + askButton.width / 2, y: askButton.y + askButton.height / 2, button: 'left', buttons: 0, clickCount: 1, pointerType: 'mouse' })
  await sleep(180)
  console.error('actions: ask click complete')
  if (await evaluate('!!document.querySelector(".obw-ai-toolbar")')) throw new Error('ask action did not close toolbar')

  console.error('actions: prepare rewrite')
  await openGallery()
  await closeExistingToolbar()
  await instrument()
  rewriteResult = await dragScenario({ name: 'rewrite-action', start: '这是一篇覆盖 Document Workspace V2', end: '渲染总览笔记。' })
  const rewriteButton = await evaluate('document.querySelector(".obw-ai-toolbar [data-ai-operation=\\"改写\\"]")?.getBoundingClientRect().toJSON() || null')
  if (!rewriteButton) throw new Error('rewrite action button missing')
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rewriteButton.x + rewriteButton.width / 2, y: rewriteButton.y + rewriteButton.height / 2, button: 'left', buttons: 1, clickCount: 1, pointerType: 'mouse' })
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rewriteButton.x + rewriteButton.width / 2, y: rewriteButton.y + rewriteButton.height / 2, button: 'left', buttons: 0, clickCount: 1, pointerType: 'mouse' })
  await sleep(180)
  console.error('actions: rewrite click complete')
  if (await evaluate('!!document.querySelector(".obw-ai-toolbar")')) throw new Error('rewrite action did not close toolbar')
  if (process.env.OBW_SELECTION_ACTIONS_ONLY === '1') {
    writeFileSync(join(OUT, 'selection.json'), JSON.stringify({ at: new Date().toISOString(), url: DEV_URL, input: 'Chrome CDP Input.dispatchMouseEvent', records, actions: { ask: askResult, rewrite: rewriteResult } }, null, 2))
    return
  }
  }

  console.error('actions: prepare dismiss')
  await openGallery()
  console.error('actions: dismiss page ready')
  await closeExistingToolbar()
  await instrument()
  const dismissResult = await dragScenario({ name: 'dismiss-actions', start: '这是一篇覆盖 Document Workspace V2', end: '渲染总览笔记。' })
  console.error('actions: dismiss selection committed')
  await realEscape()
  console.error('actions: escape sent')
  const escClosed = !(await evaluate('!!document.querySelector(".obw-ai-toolbar")'))
  const nextDismiss = await dragScenario({ name: 'external-dismiss', start: '这是一篇覆盖 Document Workspace V2', end: '渲染总览笔记。' })
  const headerPoint = await evaluate(`(() => { const r = document.querySelector('.obw-docbar-title')?.getBoundingClientRect(); return r ? { x:r.left + 5, y:r.top + 5 } : null })()`)
  if (!headerPoint) throw new Error('document header title missing')
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: headerPoint.x, y: headerPoint.y, button: 'none', buttons: 0, pointerType: 'mouse' })
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: headerPoint.x, y: headerPoint.y, button: 'left', buttons: 1, clickCount: 1, pointerType: 'mouse' })
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: headerPoint.x, y: headerPoint.y, button: 'left', buttons: 0, clickCount: 1, pointerType: 'mouse' })
  await sleep(180)
  const externalClosed = !(await evaluate('!!document.querySelector(".obw-ai-toolbar")'))
  console.error('actions: dismiss status', { escClosed, externalClosed })
  if (!escClosed || !externalClosed) throw new Error('Esc/external dismiss failed')

  const output = { at: new Date().toISOString(), url: DEV_URL, input: 'Chrome CDP Input.dispatchMouseEvent', records, actions: { ask: askResult, rewrite: rewriteResult, escClosed, externalDismiss: nextDismiss, externalClosed } }
  writeFileSync(join(OUT, 'selection.json'), JSON.stringify(output, null, 2))
  console.log(JSON.stringify({ scenarios: records.map((item) => ({ name:item.name, textLength:item.result.text.length, toolbar:item.result.toolbar, bodyMutations:item.result.bodyMutations, adds:item.result.toolbarAdds.length, removes:item.result.toolbarRemoves.length, maxJitter:[item.result.maxFrameJitter,item.result.maxTopJitter] })), actions: { escClosed, externalClosed } }, null, 2))
}

try {
  await run()
} finally {
  try { ws?.close() } catch { /* ignore */ }
}
