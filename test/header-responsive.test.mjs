import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const DEV_URL = process.env.OBW_DEV_URL || 'http://127.0.0.1:3180/'
const CDP_BASE = process.env.OBW_CDP_URL || 'http://127.0.0.1:9222'
const E2E = process.env.OBW_HEADER_E2E === '1'
const ROOT = new URL('..', import.meta.url)
const EVIDENCE = process.env.OBW_HEADER_EVIDENCE_DIR || join(decodeURIComponent(ROOT.pathname), 'recovery', 'alpha2', 'gate1-header')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function intersection(a, b) {
  if (!a || !b) return 0
  return Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left))
    * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top))
}

async function connect() {
  const targets = await fetch(CDP_BASE + '/json/list').then((response) => response.json())
  const target = targets.find((item) => item.type === 'page' && item.url.startsWith(DEV_URL.replace(/\/$/, '')))
  if (!target) throw new Error('no isolated browser target for ' + DEV_URL)
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject })
  let id = 0
  const pending = new Map()
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data)
    if (!message.id || !pending.has(message.id)) return
    const request = pending.get(message.id)
    pending.delete(message.id)
    if (message.error) request.reject(new Error(message.error.message))
    else request.resolve(message.result)
  }
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const requestId = ++id
    pending.set(requestId, { resolve, reject })
    ws.send(JSON.stringify({ id: requestId, method, params }))
    setTimeout(() => {
      if (!pending.has(requestId)) return
      pending.delete(requestId)
      reject(new Error('CDP timeout: ' + method))
    }, 20000)
  })
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text)
    return result.result?.value
  }
  await send('Runtime.enable')
  await send('Page.enable')
  await send('Page.bringToFront')
  return { ws, send, evaluate }
}

async function waitFor(page, expression, timeout = 20000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (await page.evaluate(expression)) return
    await sleep(200)
  }
  throw new Error('waitFor timeout: ' + expression)
}

async function click(page, selector) {
  return page.evaluate(`(() => { const element = document.querySelector(${JSON.stringify(selector)}); if (!element) return false; element.click(); return true })()`)
}

async function prepare(page) {
  await page.send('Page.navigate', { url: DEV_URL })
  await sleep(2200)
  if (!(await page.evaluate('!!document.querySelector(".obw-toggle-left")'))) {
    await click(page, 'button[title^="打开 Obsidian 笔记导航"]')
    await sleep(500)
  }
  await waitFor(page, '!!document.querySelector(".obw-toggle-left")')
  if (!(await page.evaluate('!!document.querySelector(".obw-drawer-left")'))) {
    await click(page, '.obw-toggle-left')
    await sleep(450)
  }
  const vault = await page.evaluate(`(() => {
    const select = document.querySelector('select[title="切换 Vault"]')
    const option = select && [...select.options].find((item) => item.textContent.trim() === 'vault-editor')
    if (!select || !option) return false
    if (select.value !== option.value) { select.value = option.value; select.dispatchEvent(new Event('change', { bubbles: true })) }
    return true
  })()`)
  assert.equal(vault, true, 'fixture vault selector exists')
  await sleep(900)
  const opened = await page.evaluate(`(() => {
    const row = [...document.querySelectorAll('.obw-nav-file, .obw-row.obw-file')].find((item) => (item.textContent || '').includes('Markdown Gallery'))
    if (!row) return false
    row.click()
    return true
  })()`)
  assert.equal(opened, true, 'Markdown Gallery fixture row exists')
  await waitFor(page, '!!document.querySelector(".obw-docbar") && !!document.querySelector(".obw-docbar-title")')
  await sleep(650)
  const closeLeft = await page.evaluate('!!document.querySelector(".obw-drawer-left .obw-nav-head button[title=\\"关闭导航\\"]")')
  if (closeLeft) {
    await click(page, '.obw-drawer-left .obw-nav-head button[title="关闭导航"]')
    await sleep(450)
  }
}

async function setDockWidth(page, width) {
  const handle = await page.evaluate(`(() => { const element = document.querySelector('.obw-doc-resize'); if (!element) return null; const rect = element.getBoundingClientRect(); return { x: rect.left + 2, y: Math.max(20, rect.top + 100), targetX: innerWidth - ${width} } })()`)
  assert.ok(handle, 'document resize handle exists')
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: handle.x, y: handle.y, button: 'none', buttons: 0 })
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: handle.x, y: handle.y, button: 'left', buttons: 1, clickCount: 1, pointerType: 'mouse' })
  for (let i = 1; i <= 10; i += 1) {
    const x = handle.x + (handle.targetX - handle.x) * i / 10
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y: handle.y, button: 'left', buttons: 1, pointerType: 'mouse' })
  }
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: handle.targetX, y: handle.y, button: 'left', buttons: 0, clickCount: 1, pointerType: 'mouse' })
  await sleep(350)
}

async function setTestTitle(page, kind) {
  return page.evaluate(`(() => {
    const title = document.querySelector('.obw-docbar-title')
    const titleText = title && title.querySelector('span:not(.obw-dirty-dot)')
    const crumb = document.querySelector('.obw-docbar-crumb')
    if (!title || !titleText || !crumb) return false
    const values = {
      short: 'Markdown Gallery',
      english: 'A very long English document title that remains meaningful while the dock narrows',
      chinese: '一篇很长但仍然有意义的中文研究笔记标题用于响应式验收',
    }
    titleText.textContent = values[${JSON.stringify(kind)}]
    title.setAttribute('title', values[${JSON.stringify(kind)}])
    const path = crumb.querySelector('.obw-crumb-path')
    if (path) path.textContent = '案件/证据/一个非常长的目录路径'
    const existingDot = title.querySelector('.obw-dirty-dot')
    if (${JSON.stringify(kind)} === 'short') existingDot?.remove()
    if (${JSON.stringify(kind)} !== 'short' && !existingDot) {
      const dot = document.createElement('span'); dot.className = 'obw-dirty-dot'; dot.title = '未保存'; dot.textContent = '●'; title.prepend(dot)
    }
    return true
  })()`)
}

async function readGeometry(page, width, titleKind) {
  return page.evaluate(`(() => {
    const box = (selector) => { const element = document.querySelector(selector); if (!element) return null; const r = element.getBoundingClientRect(); const style = getComputedStyle(element); return { left:r.left, top:r.top, right:r.right, bottom:r.bottom, width:r.width, height:r.height, scrollWidth:element.scrollWidth, clientWidth:element.clientWidth, display:style.display, text:(element.textContent || '').trim() } }
    const doc = box('.obw-doc'), bar = box('.obw-docbar'), title = box('.obw-docbar-title'), titleWrap = box('.obw-docbar-title-wrap'), center = box('.obw-docbar-center'), end = box('.obw-docbar-end')
    return { requestedWidth:${width}, titleKind:${JSON.stringify(titleKind)}, doc, bar, title, titleWrap, center, end,
      containerType: getComputedStyle(document.querySelector('.obw-doc')).containerType,
      horizontalOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth || document.body.scrollWidth > document.body.clientWidth,
      modeLabels: [...document.querySelectorAll('.obw-mode-item .obw-tb-label')].map((item) => ({ text:item.textContent, display:getComputedStyle(item).display })),
      optionalVisible: [...document.querySelectorAll('.obw-header-optional')].map((item) => ({ title:item.title, display:getComputedStyle(item).display })),
      titleTooltip: document.querySelector('.obw-docbar-title')?.getAttribute('title'),
    }
  })()`)
}

async function screenshot(page, name) {
  mkdirSync(EVIDENCE, { recursive: true })
  const result = await page.send('Page.captureScreenshot', { format: 'png' })
  const file = join(EVIDENCE, name + '.png')
  writeFileSync(file, Buffer.from(result.data, 'base64'))
  return file
}

if (!E2E) {
  test('header responsive browser matrix (set OBW_HEADER_E2E=1 to run)', { skip: 'browser E2E disabled' }, () => {})
} else {
  test('header responsive browser matrix', async () => {
    mkdirSync(EVIDENCE, { recursive: true })
    const page = await connect()
    try {
      await prepare(page)
      const records = []
      for (const width of [560, 620, 680, 760, 840]) {
        await setDockWidth(page, width)
        for (const titleKind of ['short', 'english', 'chinese']) {
          await setTestTitle(page, titleKind)
          const geometry = await readGeometry(page, width, titleKind)
          geometry.titleCenterIntersection = intersection(geometry.title, geometry.center)
          geometry.titleEndIntersection = intersection(geometry.title, geometry.end)
          assert.equal(geometry.containerType, 'inline-size', 'document work area uses an inline-size container')
          assert.equal(geometry.horizontalOverflow, false, `${width}/${titleKind}: no horizontal overflow`)
          assert.equal(geometry.titleCenterIntersection, 0, `${width}/${titleKind}: title does not overlap mode switcher`)
          assert.equal(geometry.titleEndIntersection, 0, `${width}/${titleKind}: title does not overlap end actions`)
          assert.ok(geometry.titleTooltip, `${width}/${titleKind}: full title tooltip exists`)
          if (width >= 680) assert.ok(geometry.titleWrap.width >= 160, `${width}/${titleKind}: readable title width`)
          if (width < 680) assert.ok(geometry.bar.height >= 60, `${width}/${titleKind}: compact dock uses two header rows`)
          records.push({ geometry, screenshot: await screenshot(page, `${width}-${titleKind}`) })
        }
      }
      writeFileSync(join(EVIDENCE, 'geometry.json'), JSON.stringify({ at: new Date().toISOString(), url: DEV_URL, records }, null, 2))
    } finally {
      page.ws.close()
    }
  })
}
