#!/usr/bin/env node
/**
 * Gate 3 layer verification: real browser only, no model call and no fixture write.
 * Uses the isolated 3180 profile and dev proposal injection solely to inspect UI geometry.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const EVIDENCE_DIR = join(ROOT, 'recovery', 'interaction-v3', 'gate3-layers')
const DEV_URL = 'http://127.0.0.1:3180/'
const CDP = 'http://127.0.0.1:9222'
const VAULT_ID = '2230ba52a010b5c9'
const NOTE = '合同法笔记.md'
const OLD_TEXT = '关于合同效力的分析。引用 [[证据分析#争议焦点]]。'
const SELECTION_TEXT = '关于合同效力的分析。'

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
    await sleep(500)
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

async function clickText(selector, text) {
  return evaluate(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((x) => (x.textContent || '').trim() === ${JSON.stringify(text)}); if (!el) return false; el.click(); return true })()`)
}

async function waitFor(expression, timeout = 10000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (await evaluate(expression)) return true
    await sleep(250)
  }
  return false
}

async function screenshot(name) {
  const result = await send('Page.captureScreenshot', { format: 'png' })
  const path = join(EVIDENCE_DIR, name)
  writeFileSync(path, Buffer.from(result.data, 'base64'))
  return path
}

function connect() {
  return fetch(CDP + '/json/list').then((r) => r.json()).then(async (targets) => {
    const page = targets.find((x) => x.type === 'page')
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
  })
}

async function selectReadingText() {
  return evaluate(`(() => {
    const root = document.querySelector('.obw-canvas')
    if (!root) return false
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    let node
    while ((node = walker.nextNode())) {
      const start = (node.nodeValue || '').indexOf(${JSON.stringify(SELECTION_TEXT)})
      if (start < 0) continue
      const range = document.createRange()
      range.setStart(node, start)
      range.setEnd(node, start + ${SELECTION_TEXT.length})
      const selection = window.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
      root.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: range.getBoundingClientRect().left, clientY: range.getBoundingClientRect().top }))
      return true
    }
    return false
  })()`)
}

async function geometry() {
  return evaluate(`(() => {
    const rect = (selector) => { const el = document.querySelector(selector); if (!el) return null; const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height } }
    const frame = document.querySelector('[data-shell-overlay]')?.parentElement
    const toolbar = document.querySelector('.obw-ai-toolbar')
    const more = document.querySelector('.obw-ai-toolbar-more-panel')
    const proposal = document.querySelector('.obw-proposals')
    const doc = rect('.obw-drawer-right')
    const body = rect('.obw-doc-body')
    const t = toolbar ? getComputedStyle(toolbar) : null
    const p = more ? getComputedStyle(more) : null
    const d = document.querySelector('.obw-drawer-right') ? getComputedStyle(document.querySelector('.obw-drawer-right')) : null
    const resize = document.querySelector('.obw-doc-resize')
    const r = resize ? getComputedStyle(resize) : null
    return {
      viewport: { width: innerWidth, height: innerHeight },
      doc, body,
      toolbar: toolbar ? { rect: rect('.obw-ai-toolbar'), z: t.zIndex, position: t.position } : null,
      more: more ? { rect: rect('.obw-ai-toolbar-more-panel'), z: p.zIndex } : null,
      proposal: proposal ? { rect: rect('.obw-proposals'), maxHeight: getComputedStyle(proposal).maxHeight } : null,
      motion: {
         drawerTransition: d?.transitionDuration ?? null,
         toolbarAnimation: t?.animationDuration ?? null,
         proposalAnimation: proposal ? getComputedStyle(proposal.querySelector('.obw-proposal-compact') || proposal).animationDuration : null,
       },
       layers: { dock: d?.zIndex ?? null, sticky: r?.zIndex ?? null, selection: t?.zIndex ?? null, popover: p?.zIndex ?? null },
      frameTokens: frame ? {
        dock: getComputedStyle(frame).getPropertyValue('--obw-z-dock').trim(),
        sticky: getComputedStyle(frame).getPropertyValue('--obw-z-sticky').trim(),
        selection: getComputedStyle(frame).getPropertyValue('--obw-z-selection').trim(),
        popover: getComputedStyle(frame).getPropertyValue('--obw-z-popover').trim(),
        modal: getComputedStyle(frame).getPropertyValue('--obw-z-modal').trim(),
        toast: getComputedStyle(frame).getPropertyValue('--obw-z-toast').trim(),
      } : null,
    }
  })()`)
}

async function run() {
  if (!await waitHttp(DEV_URL)) throw new Error('3180 未就绪')
  await connect()
  await send('Page.navigate', { url: DEV_URL })
  await waitFor("document.body && document.body.innerText.includes('Obsidian')", 20000)
  await sleep(1200)
  await evaluate(`(() => { const b = [...document.querySelectorAll('button')].find((x) => (x.textContent || '').trim() === '稍后配置'); if (b) b.click(); return true })()`)
  await sleep(400)
  if (!await evaluate('!!document.querySelector(".obw-drawer-left")')) await click('.obw-toggle-left')
  await waitFor('!!document.querySelector(".obw-drawer-left")', 8000)
  await sleep(700)
  const opened = await evaluate(`(() => { const el = [...document.querySelectorAll('.obw-nav-file')].find((x) => (x.getAttribute('title') || '').split(' · ')[0] === ${JSON.stringify(NOTE)}) || document.querySelector('.obw-nav-file'); if (!el) return false; el.click(); return true })()`)
  if (!opened) throw new Error('无法打开 fixture 笔记')
  if (!await waitFor('!!document.querySelector(".obw-drawer-right")', 10000)) throw new Error('文档 dock 未出现')
  await click('button[title="阅读模式"]')
  if (!await waitFor('!!document.querySelector(".obw-canvas .obw-reading-view")', 10000)) throw new Error('阅读画布未加载')

  const results = []
  const check = (name, ok, detail = '') => { results.push({ name, ok, detail }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' — ' + detail : '')) }
  const read = await selectReadingText()
  await sleep(500)
  check('阅读选区显示 AI Toolbar', read && !!(await evaluate('!!document.querySelector(".obw-ai-toolbar")')))
  let first = await geometry()
  check('Dock/Sticky/Selection token 顺序统一', JSON.stringify(first.frameTokens) === JSON.stringify({ dock: '20', sticky: '30', selection: '40', popover: '50', modal: '60', toast: '70' }), JSON.stringify(first.frameTokens))
  check('Composer 不参与高 z-index 竞争', !first.toolbar || Number(first.toolbar.z) === 40)
  const selectionInside = first.toolbar && first.body && first.toolbar.rect.left >= first.body.left && first.toolbar.rect.right <= first.body.right && first.toolbar.rect.top >= first.body.top && first.toolbar.rect.bottom <= first.body.bottom
  check('AI Toolbar 受文档正文矩形约束', !!selectionInside, JSON.stringify({ toolbar: first.toolbar?.rect, body: first.body }))
  const motionOk = first.motion?.drawerTransition?.includes('0.2s') && first.motion?.toolbarAnimation === '0.12s'
   check('Motion token 使用 120ms Toolbar / 200ms Dock', !!motionOk, JSON.stringify(first.motion))
   await screenshot('01-selection-toolbar.png')

  await click('.obw-ai-more-toggle')
  await sleep(250)
  first = await geometry()
  const moreInside = first.more && first.body && first.more.rect.left >= first.body.left && first.more.rect.right <= first.body.right && first.more.rect.top >= first.body.top && first.more.rect.bottom <= first.body.bottom
  check('More 菜单使用 popover token 且不被正文边界裁切', !!moreInside && Number(first.more.z) === 50, JSON.stringify(first.more))
  await screenshot('02-selection-toolbar-more.png')
   await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
   await sleep(100)
   const reduced = await evaluate(`(() => {
     const frame = document.querySelector('[data-shell-overlay]')?.parentElement
     const drawer = document.querySelector('.obw-drawer-right')
     const toolbar = document.querySelector('.obw-ai-toolbar')
     return {
       grid: frame ? getComputedStyle(frame).transitionDuration : '',
       drawer: drawer ? getComputedStyle(drawer).transitionDuration : '',
       toolbar: toolbar ? getComputedStyle(toolbar).animationDuration : '',
     }
   })()`)
   check('prefers-reduced-motion 关闭非必要动画', reduced.grid === '0s' && reduced.drawer === '0s' && reduced.toolbar === '0s', JSON.stringify(reduced))
   await screenshot('04-reduced-motion.png')
   await send('Emulation.setEmulatedMedia', { features: [] })
  await evaluate("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true")
  await sleep(120)
  check('Esc 关闭选区工具栏/More', !(await evaluate('!!document.querySelector(".obw-ai-toolbar")')))

  await selectReadingText(); await sleep(400)
  await evaluate("document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 2, clientY: 2 })); true")
  await sleep(120)
  check('点击外部关闭选区工具栏', !(await evaluate('!!document.querySelector(".obw-ai-toolbar")')))

  await click('button[title="Focus 专注模式"]')
  await sleep(120)
  const focusMotion = await evaluate(`(() => {
    const drawer = document.querySelector('.obw-drawer-right')
    return { focused: !!drawer?.classList.contains('obw-drawer-focus'), transition: drawer ? getComputedStyle(drawer).transitionDuration : '' }
  })()`)
  check('Focus 使用 240ms motion 且保持文档 dock', focusMotion.focused && focusMotion.transition.includes('0.24s'), JSON.stringify(focusMotion))
  await screenshot('05-focus-motion.png')
  await evaluate("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true")
  await sleep(180)

  // 触发一次真实 UI AI 操作，只为让 DocumentWorkspace 绑定当前 session；不发送模型请求。
  await selectReadingText(); await sleep(400)
  await click('[data-ai-operation="改写"]'); await sleep(900)

  const session = await evaluate("(() => { const x = localStorage.getItem('dsh.sessions.current'); return x ? JSON.parse(x).sessionId : '' })()")
  const baseUrl = DEV_URL.replace(/\/$/, '')
  const existing = await fetch(baseUrl + '/obsidian-workbench/proposals?session=' + encodeURIComponent(session)).then((r) => r.json())
  for (const proposal of existing.proposals ?? []) {
    await fetch(baseUrl + '/obsidian-workbench/proposals?session=' + encodeURIComponent(session), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'reject', proposal_id: proposal.proposalId }) })
  }
  await sleep(400)
  const raw = await fetch(baseUrl + '/obsidian-workbench/note-raw?vault=' + encodeURIComponent(VAULT_ID) + '&path=' + encodeURIComponent(NOTE)).then((r) => r.json())
  const injectResponse = await fetch(baseUrl + '/obsidian-workbench/dev/proposal-inject', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session, vault_id: VAULT_ID, path: NOTE, old_text: OLD_TEXT, new_text: OLD_TEXT + '（建议）', reason: '改写', expected_hash: raw.contentHash }) })
  const injectPayload = await injectResponse.json()
  const injected = injectResponse.ok && injectPayload.ok === true
  await waitFor('!!document.querySelector(".obw-proposals")', 5000)
  const proposal = await geometry()
  const proposalLimit = proposal.proposal && proposal.doc ? proposal.proposal.rect.height <= proposal.doc.height * 0.35 + 2 : false
  check('Proposal 保持在文档工作区且不超过文档约 35% 高度', injected && !!proposal.proposal && proposalLimit, JSON.stringify({ proposal: proposal.proposal, doc: proposal.doc }))
  check('Proposal 使用文档 dock 普通层级', !!proposal.proposal && Number(proposal.layers.dock) === 20)
  await screenshot('03-proposal.png')

  const output = { at: new Date().toISOString(), results, samples: [first, proposal], passed: results.filter((x) => x.ok).length, total: results.length }
  writeFileSync(join(EVIDENCE_DIR, 'gate3.json'), JSON.stringify(output, null, 2))
  if (output.passed !== output.total) process.exitCode = 1
}

try { await run() } catch (error) { console.error('[gate3-layers] ' + (error?.stack || error)); process.exitCode = 1 } finally { try { await send('Emulation.clearDeviceMetricsOverride') } catch { /* ignore */ } try { ws?.close() } catch { /* ignore */ } }
