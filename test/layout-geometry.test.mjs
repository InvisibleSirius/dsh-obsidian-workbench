import test from 'node:test'
import assert from 'node:assert/strict'

const CDP_BASE = process.env.OBW_CDP_URL || 'http://127.0.0.1:9222'
const DEV_URL = process.env.OBW_DEV_URL || 'http://127.0.0.1:3180/'
const DEV_API = DEV_URL.replace(/\/$/, '')
const E2E = process.env.OBW_GEOMETRY_E2E === '1'
const FIXTURE_VAULT_ID = '2230ba52a010b5c9'
const FIXTURE_NOTE = '合同法笔记.md'
const OLD_TEXT = '关于合同效力的分析。引用 [[证据分析#争议焦点]]。'
const NEW_TEXT = '关于合同效力的分析（AI 改写验证）。引用 [[证据分析#争议焦点]]。'

export function intersectionArea(a, b) {
  const width = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left))
  const height = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top))
  return width * height
}

function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)) }

async function connect() {
  const target = (await fetch(CDP_BASE + '/json/list').then(response => response.json())).find(item => item.type === 'page')
  if (!target) throw new Error('no browser page target on CDP')
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject })
  let id = 0
  const pending = new Map()
  ws.onmessage = event => {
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
  const evaluate = async expression => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text)
    return result.result?.value
  }
  await send('Runtime.enable')
  await send('Page.enable')
  return { ws, send, evaluate }
}

async function click(page, expression) {
  return page.evaluate(`(() => { const element = ${expression}; if (!element) return false; element.click(); return true })()`)
}

async function prepareFixture(page) {
  await page.send('Page.navigate', { url: DEV_URL })
  await sleep(2400)
  if (!(await page.evaluate('!!document.querySelector(".obw-drawer-left")'))) {
    await click(page, 'document.querySelector(".obw-toggle-left")')
    await sleep(500)
  }
  const selected = await page.evaluate(`(() => {
    const select = document.querySelector('select[title="切换 Vault"]')
    const option = select && [...select.options].find(item => item.textContent.trim() === 'vault-editor')
    if (!select || !option) return false
    if (select.value !== option.value) {
      select.value = option.value
      select.dispatchEvent(new Event('change', { bubbles: true }))
    }
    return true
  })()`)
  assert.equal(selected, true, 'fixture vault selector exists')
  await sleep(1000)
  let opened = false
  for (let attempt = 0; attempt < 20 && !opened; attempt += 1) {
    opened = await click(page, '([...document.querySelectorAll(".obw-nav-file")].find(element => (element.textContent || "").includes("合同法")) || document.querySelector(".obw-nav-file"))')
    if (!opened) await sleep(250)
  }
  assert.equal(opened, true, 'fixture note row exists')
  await sleep(1800)
  const more = await click(page, 'document.querySelector(".obw-more button[title=\\"更多操作\\"]")')
  assert.equal(more, true, 'document More menu exists')
  const context = await click(page, '([...document.querySelectorAll(".obw-more-item")].find(element => element.textContent.trim() === "加入上下文"))')
  assert.equal(context, true, 'fixture context action exists')
  await sleep(650)
}

async function setMode(page, label) {
  const clicked = await click(page, `([...document.querySelectorAll('.obw-mode-item')].find(element => element.textContent.trim() === ${JSON.stringify(label)}))`)
  assert.equal(clicked, true, `mode button ${label} exists`)
  await sleep(40)
}

async function setComposerLines(page, count) {
  const value = Array.from({ length: count }, (_, index) => `几何验收输入第 ${index + 1} 行`).join('\n')
  await page.evaluate(`(() => {
    const input = document.querySelector('textarea:enabled')
    if (!input) return false
    input.focus()
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
    setter.call(input, ${JSON.stringify(value)})
    input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: null }))
    return true
  })()`)
  await sleep(20)
}

async function setDocWidth(page, width) {
  const changed = await page.evaluate(`(() => {
    const resize = document.querySelector('.obw-doc-resize')
    if (!resize) return false
    const x = innerWidth - ${width}
    resize.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: x }))
    window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: x }))
    window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: x }))
    return true
  })()`)
  assert.equal(changed, true, 'document resize handle exists')
  await sleep(40)
}

async function openOrCloseLeft(page, open) {
  const present = await page.evaluate('!!document.querySelector(".obw-drawer-left")')
  if (present === open) return
  const selector = open ? '.obw-toggle-left' : '.obw-drawer-left .obw-nav-head button[title="关闭导航"]'
  assert.equal(await click(page, `document.querySelector(${JSON.stringify(selector)})`), true, open ? 'open left navigation' : 'close left navigation')
  await sleep(260)
}

async function openOutline(page, open) {
  const present = await page.evaluate('!!document.querySelector(".obw-aside")')
  if (present === open) return
  const selector = open ? '.obw-docbar-end button[title^="展开辅助栏"]' : '.obw-aside-close'
  assert.equal(await click(page, `document.querySelector(${JSON.stringify(selector)})`), true, open ? 'open outline' : 'close outline')
  await sleep(180)
}

async function injectProposal(page) {
  const session = await page.evaluate(`(() => { const raw = localStorage.getItem('dsh.sessions.current'); return raw ? JSON.parse(raw).sessionId : '' })()`)
  if (!session) return false
  const raw = await fetch(DEV_API + '/obsidian-workbench/note-raw?vault=' + encodeURIComponent(FIXTURE_VAULT_ID) + '&path=' + encodeURIComponent(FIXTURE_NOTE)).then(response => response.json())
  const response = await fetch(DEV_API + '/obsidian-workbench/dev/proposal-inject', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ session, vault_id: FIXTURE_VAULT_ID, path: FIXTURE_NOTE, old_text: OLD_TEXT, new_text: NEW_TEXT, reason: '改写', expected_hash: raw.contentHash }),
  })
  if (!response.ok) return false
  for (let index = 0; index < 20; index += 1) {
    if (await page.evaluate('!!document.querySelector(".obw-proposal")')) return true
    await sleep(150)
  }
  return false
}

async function readGeometry(page) {
  return page.evaluate(`(() => {
    const rect = selector => {
      const element = document.querySelector(selector)
      if (!element) return null
      const value = element.getBoundingClientRect()
      return { left: value.left, top: value.top, right: value.right, bottom: value.bottom, width: value.width, height: value.height }
    }
    const frame = document.querySelector('[data-shell-overlay]')?.parentElement
    return {
      viewport: { width: innerWidth, height: innerHeight },
      conversation: rect('[data-conversation-scroll]'),
      composer: rect('[data-composer-seat]'),
      document: rect('.obw-drawer-right'),
      proposal: rect('.obw-proposals'),
      outline: rect('.obw-aside'),
      left: rect('.obw-drawer-left'),
      horizontalOverflow: document.documentElement.scrollWidth > innerWidth,
      bridge: frame?.hasAttribute('data-obw-layout-bridge') === true,
      state: frame?.dataset.obwLayoutState || null,
    }
  })()`)
}

function assertNoOverlap(geometry, label) {
  assert.equal(geometry.bridge, true, `${label}: Layout Bridge is active`)
  assert.equal(geometry.horizontalOverflow, false, `${label}: no horizontal overflow`)
  if (!geometry.document) return
  assert.equal(intersectionArea(geometry.composer, geometry.document), 0, `${label}: composer/document intersection area`)
  assert.equal(intersectionArea(geometry.conversation, geometry.document), 0, `${label}: conversation/document intersection area`)
  assert.ok(geometry.composer.right <= geometry.document.left - 12, `${label}: composer has 12px clearance`)
}

test('intersectionArea rejects every positive rectangle overlap', () => {
  assert.equal(intersectionArea({ left: 0, top: 0, right: 10, bottom: 10 }, { left: 10, top: 0, right: 20, bottom: 10 }), 0)
  assert.equal(intersectionArea({ left: 0, top: 0, right: 10, bottom: 10 }, { left: 5, top: 5, right: 20, bottom: 20 }), 25)
})

test('Gate 1 browser geometry matrix has no dock overlap', { skip: !E2E }, async () => {
  const page = await connect()
  const evidence = []
  try {
    await prepareFixture(page)
    for (const [width, height] of [[1440, 900], [1680, 950], [1920, 1080], [1280, 800]]) {
      await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
      await sleep(450)
      for (const leftOpen of [false, true]) {
        await openOrCloseLeft(page, leftOpen)
        for (const docWidth of [560, 680, 760]) {
          await setDocWidth(page, docWidth)
          for (const mode of ['阅读', '编辑', '分屏']) {
            await setMode(page, mode)
            for (const lines of [0, 8, 16]) {
              await setComposerLines(page, lines)
              const geometry = await readGeometry(page)
              const label = `${width}x${height}/${leftOpen ? 'left-open' : 'left-closed'}/${docWidth}/${mode}/${lines}-lines`
              assertNoOverlap(geometry, label)
              evidence.push({ label, geometry })
            }
          }
        }
      }
    }
    await setMode(page, '阅读')
    await setComposerLines(page, 8)
    await openOutline(page, true)
    assertNoOverlap(await readGeometry(page), 'outline-open')
    const proposal = await injectProposal(page)
    assert.equal(proposal, true, 'proposal fixture is visible')
    assertNoOverlap(await readGeometry(page), 'proposal-open')
    console.log(JSON.stringify({ passed: evidence.length + 2, evidence }, null, 2))
  } finally {
    await page.send('Emulation.clearDeviceMetricsOverride').catch(() => {})
    page.ws.close()
  }
})
