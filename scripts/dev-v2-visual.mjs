#!/usr/bin/env node
/**
 * dev-v2-visual.mjs — Gate 5 dev-only visual/interaction contract.
 *
 * 只连接隔离 3180 + fixtures/vault-editor；不调用模型、不写 Vault、不触碰生产 3080。
 * 验证阅读/编辑/分屏三种选区工具栏、More/Esc/外部点击、窄屏定位、紧凑入口和截图证据。
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const DEV_URL = process.env.OBW_DEV_URL || 'http://127.0.0.1:3180/'
const CDP = 'http://127.0.0.1:' + (process.env.CDP_PORT || '9222')
const OUT = process.env.OBW_EVIDENCE_DIR || join(ROOT, 'recovery', 'ui-v2', 'gate5-visual')
const NOTE = '合同法笔记.md'
const SELECT_TEXT = '关于合同效力的分析。'

let ws
let id = 0
const pending = new Map()
const events = new Map()
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function send(method, params = {}) {
  const requestId = ++id
  return new Promise((resolve, reject) => {
    pending.set(requestId, { resolve, reject })
    ws.send(JSON.stringify({ id: requestId, method, params }))
    setTimeout(() => {
      if (pending.has(requestId)) { pending.delete(requestId); reject(new Error('timeout ' + method)) }
    }, 20000)
  })
}

function once(method, timeout = 15000) {
  return new Promise((resolve, reject) => {
    const list = events.get(method) || []
    list.push(resolve)
    events.set(method, list)
    setTimeout(() => reject(new Error('event timeout ' + method)), timeout)
  })
}

async function evalJs(expression) {
  const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text || 'page eval error')
  return result.result?.value
}

async function waitFor(expression, timeout = 15000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    try {
      const value = await evalJs(expression)
      if (value) return value
    } catch { /* keep polling */ }
    await sleep(300)
  }
  return null
}

async function connect() {
  const targets = await fetch(CDP + '/json/list').then((r) => r.json())
  const page = targets.find((target) => target.type === 'page')
  if (!page) throw new Error('no Chrome page target on CDP 9222')
  ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(new Error('CDP websocket failed')) })
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data)
    if (message.id && pending.has(message.id)) {
      const request = pending.get(message.id)
      pending.delete(message.id)
      if (message.error) request.reject(new Error(message.error.message))
      else request.resolve(message.result)
    } else if (message.method && events.has(message.method)) {
      const list = events.get(message.method)
      events.delete(message.method)
      const resolve = list.shift()
      if (resolve) resolve(message.params)
    }
  }
}

async function clickByText(selector, text) {
  return evalJs(`(() => {
    const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((item) => (item.textContent || '').trim() === ${JSON.stringify(text)})
    if (!el) return false
    el.click(); return true
  })()`)
}

async function clickSelector(selector) {
  return evalJs(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.click(); return true })()`)
}

async function selectText(selector, text) {
  const prepared = await evalJs(`(() => {
    const root = document.querySelector(${JSON.stringify(selector)})
    if (!root) return false
    const isCodeMirror = root.classList.contains('cm-content')
    const lines = isCodeMirror ? [...root.querySelectorAll('.cm-line')] : []
    const entries = []
    let full = ''
    if (isCodeMirror) {
      for (let li = 0; li < lines.length; li += 1) {
        const line = lines[li]
        const nodes = []
        const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT)
        let node
        while ((node = walker.nextNode())) nodes.push(node)
        const lineText = nodes.map((item) => item.nodeValue || '').join('')
        entries.push({ start: full.length, lineText, nodes })
        full += lineText + (li < lines.length - 1 ? '\\n' : '')
      }
    } else {
      const nodes = []
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      let node
      while ((node = walker.nextNode())) nodes.push(node)
      const lineText = nodes.map((item) => item.nodeValue || '').join('')
      entries.push({ start: 0, lineText, nodes })
      full = lineText
    }
    const index = full.indexOf(${JSON.stringify(text)})
    if (index < 0) return false
    const point = (offset) => {
      for (const entry of entries) {
        const lineEnd = entry.start + entry.lineText.length
        if (offset <= lineEnd) {
          let cursor = entry.start
          for (const item of entry.nodes) {
            const end = cursor + (item.nodeValue || '').length
            if (offset <= end) return { node: item, offset: Math.max(0, offset - cursor) }
            cursor = end
          }
        }
      }
      const last = entries[entries.length - 1]?.nodes.at(-1)
      return last ? { node: last, offset: (last.nodeValue || '').length } : null
    }
    const start = point(index); const end = point(index + ${text.length})
    if (!start || !end) return false
    if (isCodeMirror) {
      root.focus?.()
      const a = document.createRange(); a.setStart(start.node, start.offset); a.collapse(true)
      const b = document.createRange(); b.setStart(end.node, end.offset); b.collapse(true)
      return { kind: 'cm', start: a.getBoundingClientRect().toJSON(), end: b.getBoundingClientRect().toJSON() }
    }
    const range = document.createRange()
    range.setStart(start.node, start.offset); range.setEnd(end.node, end.offset)
    const selection = window.getSelection()
    selection.removeAllRanges(); selection.addRange(range)
    document.dispatchEvent(new Event('selectionchange', { bubbles: true }))
    const rect = range.getBoundingClientRect()
    root.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, clientX: rect.left + 4, clientY: rect.top + 4, button: 0 }))
    return { kind: 'dom', selected: selection.toString(), rect: { top: rect.top, left: rect.left, width: rect.width, height: rect.height } }
  })()`)
  if (!prepared) return false
  if (prepared.kind === 'dom') return prepared
  const yStart = prepared.start.top + prepared.start.height / 2
  const yEnd = prepared.end.top + prepared.end.height / 2
  const xEnd = Math.max(prepared.end.left - 1, prepared.end.left)
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: prepared.start.left + 1, y: yStart, button: 'left', buttons: 1, clickCount: 1 })
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: xEnd, y: yEnd, button: 'none', buttons: 1 })
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: xEnd, y: yEnd, button: 'left', buttons: 0, clickCount: 1 })
  return evalJs(`(() => { const selection = window.getSelection(); const range = selection && selection.rangeCount ? selection.getRangeAt(0) : null; const rect = range?.getBoundingClientRect(); return { kind: 'cm', selected: selection ? selection.toString() : '', rect: rect ? { top: rect.top, left: rect.left, width: rect.width, height: rect.height } : null } })()`)
}

async function toolbarContract(source) {
  return waitFor(`(() => {
    const el = document.querySelector('.obw-ai-toolbar[role="toolbar"]')
    if (!el) return null
    const rect = el.getBoundingClientRect()
    return { source: el.dataset.selectionSource, visible: rect.width > 0 && rect.height > 0, position: getComputedStyle(el).position, rect: { top: rect.top, left: rect.left, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height }, selectedLength: el.dataset.selectionLength, sourceExpected: ${JSON.stringify(source)}, ask: !!el.querySelector('[data-ai-operation="询问"]'), rewrite: !!el.querySelector('[data-ai-operation="改写"]'), more: !!el.querySelector('.obw-ai-more-toggle') }
  })()`)
}

async function screenshot(name) {
  const result = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  const file = join(OUT, name)
  writeFileSync(file, Buffer.from(result.data, 'base64'))
  return file
}

async function main() {
  mkdirSync(OUT, { recursive: true })
  await connect()
  await send('Page.enable'); await send('Runtime.enable')
  const state = await fetch(DEV_URL.replace(/\/$/, '') + '/obsidian-workbench/state').then((r) => r.json())
  const fixture = state.vaults?.find((vault) => vault.name === 'vault-editor' && vault.active && vault.allowWrite)
  const results = []
  const check = (name, ok, detail = '') => { results.push({ name, ok, detail }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' — ' + detail : '')) }
  check('3180 state 为 fixture vault-editor 且允许测试写入', !!fixture && /fixtures[\\/]vault-editor$/.test(fixture.path), JSON.stringify(fixture || state))
  check('目标 URL 不是生产 3080', !DEV_URL.includes(':3080'), DEV_URL)

  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  const loaded = once('Page.loadEventFired', 15000).catch(() => {})
  await send('Page.navigate', { url: DEV_URL })
  await loaded
  await sleep(2500)
  if (await evalJs("document.body.innerText.includes('添加一个 API Key 开始使用')")) await clickByText('button', '稍后配置')
  const leftOpen = await evalJs("(() => { const el = document.querySelector('.obw-drawer-left'); return !!el && el.getBoundingClientRect().width > 20 })()")
  if (!leftOpen) await clickSelector('.obw-toggle-left')
  await sleep(500)
  await evalJs(`(() => { const el = [...document.querySelectorAll('.obw-drawer-left .obw-nav-file')].find((item) => (item.getAttribute('title') || '').split(' · ')[0] === ${JSON.stringify(NOTE)}); if (!el) return false; el.click(); return true })()`)
  await waitFor("!!document.querySelector('.obw-docbar-title')", 10000)
  await clickByText('.obw-mode-item', '阅读')
  await waitFor(`!!document.querySelector('.obw-reading-body') && document.querySelector('.obw-reading-body').textContent.includes(${JSON.stringify(SELECT_TEXT)})`, 10000)

  const readSelection = await selectText('.obw-reading-body', SELECT_TEXT)
  const readToolbar = await toolbarContract('reading')
  check('阅读模式可选中文本并显示浮动工具栏', !!readSelection && readSelection.selected === SELECT_TEXT && !!readToolbar?.visible && readToolbar.source === 'reading' && readToolbar.position === 'fixed', JSON.stringify({ readSelection, readToolbar }))
  const readingShot = await screenshot('01-reading-selection-toolbar.png')
  await clickSelector('.obw-ai-more-toggle')
  const moreVisible = await waitFor("!!document.querySelector('.obw-ai-toolbar [role=menu]')", 2000)
  const moreShot = await screenshot('02-reading-toolbar-more.png')
  check('阅读模式 More 菜单可展开', !!moreVisible)
  await evalJs("document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 2, clientY: 2 })); true")
  await sleep(150)
  check('外部点击关闭浮动工具栏', !(await evalJs("!!document.querySelector('.obw-ai-toolbar')")))
  await selectText('.obw-reading-body', SELECT_TEXT)
  await waitFor("!!document.querySelector('.obw-ai-toolbar')", 2000)
  await evalJs("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true")
  await sleep(150)
  check('Esc 关闭浮动工具栏', !(await evalJs("!!document.querySelector('.obw-ai-toolbar')")))

  await clickByText('.obw-mode-item', '编辑')
  await waitFor("!!document.querySelector('.obw-cm-host .cm-editor')", 8000)
  const editSelection = await selectText('.obw-cm-host .cm-content', SELECT_TEXT)
  const editToolbar = await toolbarContract('editing')
  check('编辑模式 CodeMirror 选区工具栏可见', !!editSelection && editSelection.selected === SELECT_TEXT && !!editToolbar?.visible && editToolbar.source === 'editing', JSON.stringify({ editSelection, editToolbar }))
  const editShot = await screenshot('03-edit-selection-toolbar.png')

  await clickByText('.obw-mode-item', '分屏')
  await waitFor("!!document.querySelector('.obw-split') && document.querySelectorAll('.obw-split-pane').length === 2", 8000)
  const splitSelection = await selectText('.obw-split-source .cm-content', SELECT_TEXT)
  const splitToolbar = await toolbarContract('split')
  check('分屏源码选区工具栏可见', !!splitSelection && splitSelection.selected === SELECT_TEXT && !!splitToolbar?.visible && splitToolbar.source === 'split', JSON.stringify({ splitSelection, splitToolbar }))
  const splitShot = await screenshot('04-split-selection-toolbar.png')

  await send('Emulation.setDeviceMetricsOverride', { width: 560, height: 900, deviceScaleFactor: 1, mobile: false })
  await sleep(300)
  const narrowToolbar = await toolbarContract('split')
  check('窄屏工具栏不越出视口', !!narrowToolbar?.visible && narrowToolbar.rect.left >= 0 && narrowToolbar.rect.right <= 560, JSON.stringify(narrowToolbar))
  const narrowShot = await screenshot('05-narrow-selection-toolbar.png')

  const qa = await evalJs(`(() => ({
    note: !!document.querySelector('button[aria-label="询问当前笔记"]'),
    more: !!document.querySelector('button[aria-label="更多操作"]'),
    cm: !!document.querySelector('.cm-editor'),
    split: !!document.querySelector('.obw-split')
  }))()`)
  check('顶部当前笔记问答入口可见且可访问', qa.note && qa.more)
  check('分屏源码/预览双面板存在', qa.split && qa.cm)

  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  writeFileSync(join(OUT, 'visual.json'), JSON.stringify({ at: new Date().toISOString(), url: DEV_URL, fixture: fixture?.path, screenshots: [readingShot, moreShot, editShot, splitShot, narrowShot], results }, null, 2))
  const failed = results.filter((result) => !result.ok)
  console.log('SUMMARY: ' + (results.length - failed.length) + '/' + results.length + ' passed')
  ws.close()
  process.exit(failed.length ? 1 : 0)
}

main().catch((error) => { console.error('[visual] ' + (error.stack || error)); try { ws?.close() } catch {} process.exit(1) })
