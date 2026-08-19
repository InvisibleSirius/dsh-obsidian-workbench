#!/usr/bin/env node
/** Gate 5: real browser visual matrix at the four required viewport sizes. */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const EVIDENCE_DIR = join(ROOT, 'recovery', 'interaction-v3', 'gate5-visual')
const DEV_URL = 'http://127.0.0.1:3180/'
const VAULT_ID = '2230ba52a010b5c9'
const NOTE = '合同法笔记.md'
const SELECT_TEXT = '关于合同效力的分析。'
const OLD_TEXT = '关于合同效力的分析。引用 [[证据分析#争议焦点]]。'
const SIZES = [
  { name: '1280x800', width: 1280, height: 800 },
  { name: '1440x900', width: 1440, height: 900 },
  { name: '1680x950', width: 1680, height: 950 },
  { name: '1920x1080', width: 1920, height: 1080 },
]

mkdirSync(EVIDENCE_DIR, { recursive: true })
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
let ws
let nextId = 0
const pending = new Map()

async function waitHttp(url, timeout = 45000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(2500) })
      if (res.status === 200) return true
    } catch { /* keep waiting */ }
    await sleep(400)
  }
  return false
}

function send(method, params = {}) {
  const id = ++nextId
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject })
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
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text)
  return result.result?.value
}

async function click(selector) {
  return evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.click(); return true })()`)
}

async function waitFor(expression, timeout = 10000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (await evaluate(expression)) return true
    await sleep(180)
  }
  return false
}

async function screenshot(name) {
  const result = await send('Page.captureScreenshot', { format: 'png' })
  const path = join(EVIDENCE_DIR, name)
  writeFileSync(path, Buffer.from(result.data, 'base64'))
  return path
}

async function selectReadingText() {
  return evaluate(`(() => {
    const root = document.querySelector('.obw-canvas')
    if (!root) return false
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    let node
    while ((node = walker.nextNode())) {
      const start = (node.nodeValue || '').indexOf(${JSON.stringify(SELECT_TEXT)})
      if (start < 0) continue
      const range = document.createRange()
      range.setStart(node, start)
      range.setEnd(node, start + ${SELECT_TEXT.length})
      const selection = window.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
      root.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: range.getBoundingClientRect().left, clientY: range.getBoundingClientRect().top }))
      return true
    }
    return false
  })()`)
}

async function metrics() {
  return evaluate(`(() => {
    const rect = (selector) => { const el = document.querySelector(selector); if (!el) return null; const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height } }
    const within = (inner, outer) => !!inner && !!outer && inner.left >= outer.left - 1 && inner.top >= outer.top - 1 && inner.right <= outer.right + 1 && inner.bottom <= outer.bottom + 1
    const frame = document.querySelector('[data-shell-overlay]')?.parentElement
    const drawer = rect('.obw-drawer-right')
    const doc = rect('.obw-doc')
    const body = rect('.obw-doc-body')
    const toolbar = rect('.obw-ai-toolbar')
    const more = rect('.obw-ai-toolbar-more-panel')
    const proposal = rect('.obw-proposals')
    const focus = !!document.querySelector('.obw-drawer-focus')
    const drawerStyle = document.querySelector('.obw-drawer-right') ? getComputedStyle(document.querySelector('.obw-drawer-right')) : null
    return {
      viewport: { width: innerWidth, height: innerHeight },
      drawer, doc, body, toolbar, more, proposal, focus,
      bounded: {
        drawerViewport: !!drawer && drawer.left >= -1 && drawer.top >= -1 && drawer.right <= innerWidth + 1 && drawer.bottom <= innerHeight + 1,
        docDrawer: within(doc, drawer),
        bodyDoc: within(body, doc),
        toolbarBody: !toolbar || within(toolbar, body),
        moreBody: !more || within(more, body),
        proposalDrawer: !proposal || within(proposal, drawer),
        proposalLimit: !proposal || !doc || proposal.height <= doc.height * .35 + 2,
      },
      layers: {
        dock: drawerStyle?.zIndex ?? null,
        selection: document.querySelector('.obw-ai-toolbar') ? getComputedStyle(document.querySelector('.obw-ai-toolbar')).zIndex : null,
        popover: document.querySelector('.obw-ai-toolbar-more-panel') ? getComputedStyle(document.querySelector('.obw-ai-toolbar-more-panel')).zIndex : null,
      },
      tokens: frame ? {
        instant: getComputedStyle(frame).getPropertyValue('--obw-motion-instant').trim(),
        fast: getComputedStyle(frame).getPropertyValue('--obw-motion-fast').trim(),
        panel: getComputedStyle(frame).getPropertyValue('--obw-motion-panel').trim(),
        focus: getComputedStyle(frame).getPropertyValue('--obw-motion-focus').trim(),
        easing: getComputedStyle(frame).getPropertyValue('--obw-ease-standard').trim(),
      } : null,
    }
  })()`)
}

async function connect() {
  const targets = await fetch('http://127.0.0.1:9222/json/list').then((res) => res.json())
  const page = targets.find((target) => target.type === 'page')
  if (!page) throw new Error('没有可用 Chrome page target')
  ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(new Error('CDP WebSocket 连接失败')) })
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data)
    if (!message.id || !pending.has(message.id)) return
    const request = pending.get(message.id)
    pending.delete(message.id)
    if (message.error) request.reject(new Error(message.error.message))
    else request.resolve(message.result)
  }
  await send('Runtime.enable')
  await send('Page.enable')
}

async function openFixture() {
  await send('Page.navigate', { url: DEV_URL })
  if (!await waitFor('!!document.querySelector(".obw-overlay")', 20000)) throw new Error('Workbench 未加载')
  await sleep(1400)
  await evaluate(`(() => { const b = [...document.querySelectorAll('button')].find((x) => (x.textContent || '').trim() === '稍后配置'); if (b) b.click(); return true })()`)
  await sleep(400)
  if (!await evaluate('!!document.querySelector(".obw-drawer-left")')) {
    await click('.obw-toggle-left')
    await sleep(500)
  }
  if (!await waitFor('!!document.querySelector(".obw-drawer-left")', 8000)) throw new Error('左侧导航未加载')
  const opened = await evaluate(`(() => { const el = [...document.querySelectorAll('.obw-nav-file')].find((x) => (x.getAttribute('title') || '').split(' · ')[0] === ${JSON.stringify(NOTE)}) || document.querySelector('.obw-nav-file'); if (!el) return false; el.click(); return true })()`)
  if (!opened) throw new Error('无法打开 fixture 笔记')
  if (!await waitFor('!!document.querySelector(".obw-drawer-right")', 10000)) throw new Error('右侧文档 dock 未加载')
  const reading = await evaluate('!!document.querySelector(".obw-reading-view")')
  if (!reading) await click('button[title="阅读模式"]')
  if (!await waitFor('!!document.querySelector(".obw-canvas .obw-reading-view")', 10000)) throw new Error('阅读画布未加载')
  await sleep(300)
}

async function cleanProposals(session) {
  const base = DEV_URL.replace(/\/$/, '')
  const current = await fetch(base + '/obsidian-workbench/proposals?session=' + encodeURIComponent(session)).then((res) => res.json())
  for (const proposal of current.proposals ?? []) {
    await fetch(base + '/obsidian-workbench/proposals?session=' + encodeURIComponent(session), {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'reject', proposal_id: proposal.proposalId }),
    })
  }
}

async function injectProposal(session, expectedHash) {
  const base = DEV_URL.replace(/\/$/, '')
  return fetch(base + '/obsidian-workbench/dev/proposal-inject', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      session, vault_id: VAULT_ID, path: NOTE, old_text: OLD_TEXT,
      new_text: OLD_TEXT + '（Gate 5 visual）', reason: '视觉验收', expected_hash: expectedHash,
    }),
  }).then(async (res) => ({ ok: res.ok, body: await res.json() }))
}

async function run() {
  if (!await waitHttp(DEV_URL)) throw new Error('3180 未就绪')
  await connect()
  const results = []
  const screenshots = []
  const check = (size, name, ok, detail = '') => {
    results.push({ size, name, ok: !!ok, detail })
    console.log((ok ? 'PASS ' : 'FAIL ') + size + ' — ' + name + (detail ? ' — ' + detail : ''))
  }

  // 先在非 medium 布局打开 fixture；1280 的 medium 规则会自动收起左导航，但保留已打开文档。
  await send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false })
  await openFixture()

  for (const size of SIZES) {
    await send('Emulation.setDeviceMetricsOverride', { width: size.width, height: size.height, deviceScaleFactor: 1, mobile: false })
    if (!await waitFor('!!document.querySelector(".obw-drawer-right")', 8000)) throw new Error(size.name + ' 文档 dock 未保留')
    await sleep(280)
    let m = await metrics()
    check(size.name, 'dock/document 初始几何无 viewport 溢出', m.bounded.drawerViewport && m.bounded.docDrawer && m.bounded.bodyDoc, JSON.stringify({ drawer: m.drawer, doc: m.doc, body: m.body }))
    const motionTokensOk = m.tokens?.instant === '80ms' && m.tokens.fast === '120ms' && m.tokens.panel === '200ms' && m.tokens.focus === '240ms' && m.tokens.easing?.replace(/\s/g, '') === 'cubic-bezier(.2,.8,.2,1)'
    check(size.name, 'motion tokens 在真实浏览器生效', motionTokensOk, JSON.stringify(m.tokens))

    const selected = await selectReadingText()
    await sleep(250)
    check(size.name, 'Selection Toolbar 显示且位于正文边界内', selected && !!(await evaluate('!!document.querySelector(".obw-ai-toolbar")')), '')
    m = await metrics()
    check(size.name, 'Selection Toolbar 不越出正文', m.bounded.toolbarBody, JSON.stringify(m.toolbar))
    screenshots.push(await screenshot(size.name + '-01-toolbar.png'))

    await click('.obw-ai-more-toggle')
    await sleep(180)
    m = await metrics()
    check(size.name, 'More 面板不越出正文', m.bounded.moreBody && m.layers.popover === '50', JSON.stringify({ more: m.more, z: m.layers.popover }))
    screenshots.push(await screenshot(size.name + '-02-more.png'))
    await evaluate("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true")
    await sleep(100)

    await click('button[title="Focus 专注模式"]')
    await sleep(180)
    m = await metrics()
    check(size.name, 'Focus dock 仍在 viewport 内', m.focus && m.bounded.drawerViewport && m.bounded.docDrawer, JSON.stringify({ drawer: m.drawer, doc: m.doc }))
    screenshots.push(await screenshot(size.name + '-03-focus.png'))
    await evaluate("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true")
    await sleep(180)

    await selectReadingText(); await sleep(220)
    await click('[data-ai-operation="改写"]'); await sleep(500)
    const session = await evaluate("(() => { const x = localStorage.getItem('dsh.sessions.current'); return x ? JSON.parse(x).sessionId : '' })()")
    await cleanProposals(session)
    const raw = await fetch(DEV_URL.replace(/\/$/, '') + '/obsidian-workbench/note-raw?vault=' + encodeURIComponent(VAULT_ID) + '&path=' + encodeURIComponent(NOTE)).then((res) => res.json())
    const injected = await injectProposal(session, raw.contentHash)
    if (!await waitFor('!!document.querySelector(".obw-proposals")', 6000)) throw new Error(size.name + ' Proposal 未显示')
    await sleep(160)
    m = await metrics()
    check(size.name, 'Proposal 不越出 dock 且高度不超过 35%', injected.ok && m.bounded.proposalDrawer && m.bounded.proposalLimit, JSON.stringify({ proposal: m.proposal, doc: m.doc }))
    screenshots.push(await screenshot(size.name + '-04-proposal.png'))
    await click('[data-proposal-action="reject"]')
    await sleep(220)
  }

  const output = { at: new Date().toISOString(), sizes: SIZES, results, screenshots, passed: results.filter((item) => item.ok).length, total: results.length }
  writeFileSync(join(EVIDENCE_DIR, 'gate5.json'), JSON.stringify(output, null, 2))
  console.log(`Gate 5: ${output.passed}/${output.total} PASS`)
  if (output.passed !== output.total) process.exitCode = 1
}

try { await run() } catch (error) { console.error('[gate5-visual] ' + (error?.stack || error)); process.exitCode = 1 } finally {
  try { await send('Emulation.clearDeviceMetricsOverride') } catch { /* ignore */ }
  try { ws?.close() } catch { /* ignore */ }
}
