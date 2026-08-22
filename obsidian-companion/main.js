/* eslint-disable no-console */
'use strict'

const {
  addIcon,
  MarkdownRenderer,
  MarkdownView,
  Notice,
  Plugin,
  PluginSettingTab,
  Setting,
  requestUrl,
  setIcon,
} = require('obsidian')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const DEFAULT_SETTINGS = {
  serverUrl: 'http://127.0.0.1:3080',
  tokenPath: '~/.dsh/storages/obsidian-workbench/bridge-token',
  autoSync: true,
  showOnSelection: true,
  hudPosition: null,
  hudSize: { width: 390, height: 610 },
  hudPinned: false,
  hudMode: 'ask',
  hudOperation: '改写',
  capturePath: 'Inbox/AI 快速捕获.md',
}

const QUICK_PROMPTS = [
  ['总结', '请用简洁的层级要点总结当前内容，并标出仍需核对的事实。'],
  ['解释', '请用清晰、准确的语言解释当前内容，保留关键概念和限定条件。'],
  ['找矛盾', '请检查当前内容中的矛盾、论证跳跃、证据不足与可能的反例。'],
  ['提取待办', '请从当前内容中提取可以立即执行的待办事项，并按优先级排序。'],
]

const EDIT_OPERATIONS = ['改写', '精简', '扩写', '学术化', '解释', '提取要点', '补充论证', '检查逻辑', '自定义']
const DEEPSEEK_WHALE_ICON_ID = 'deepseek-whale'
const DEEPSEEK_WHALE_PATH = 'M23.748 4.651c-.254-.124-.364.113-.512.233-.051.04-.094.09-.137.137-.372.397-.806.657-1.373.626-.829-.046-1.537.214-2.163.848-.133-.782-.575-1.248-1.247-1.548-.352-.155-.708-.311-.955-.65-.172-.24-.219-.509-.305-.774-.055-.16-.11-.323-.293-.35-.2-.031-.278.136-.356.276-.313.572-.434 1.202-.422 1.84.027 1.436.633 2.58 1.838 3.393.137.094.172.187.129.323-.082.28-.18.553-.266.833-.055.179-.137.218-.328.14a5.5 5.5 0 0 1-1.737-1.179c-.857-.828-1.631-1.743-2.597-2.46a12 12 0 0 0-.689-.47c-.985-.957.13-1.743.387-1.836.27-.098.094-.433-.778-.428-.872.003-1.67.295-2.687.685a3 3 0 0 1-.465.136 9.6 9.6 0 0 0-2.883-.101c-1.885.21-3.39 1.1-4.497 2.622C.082 8.776-.231 10.854.152 13.02c.403 2.284 1.568 4.175 3.36 5.653 1.857 1.533 3.997 2.284 6.438 2.14 1.482-.085 3.132-.284 4.994-1.86.47.234.962.328 1.78.398.629.058 1.235-.031 1.705-.129.735-.155.684-.836.418-.961-2.155-1.004-1.682-.595-2.112-.926 1.095-1.295 2.768-3.598 3.284-6.733.05-.346.115-.834.108-1.114-.004-.171.035-.238.23-.257a4.2 4.2 0 0 0 1.545-.475c1.397-.763 1.96-2.016 2.093-3.517.02-.23-.004-.467-.247-.588M11.58 18.168c-2.088-1.642-3.101-2.183-3.52-2.16-.39.024-.32.472-.234.763.09.288.207.487.371.74.114.167.192.416-.113.603-.673.416-1.842-.14-1.897-.168-1.361-.801-2.5-1.86-3.301-3.306-.775-1.393-1.225-2.888-1.299-4.482-.02-.385.094-.522.477-.592a4.7 4.7 0 0 1 1.53-.038c2.131.311 3.946 1.264 5.467 2.774.868.86 1.525 1.887 2.202 2.89.72 1.066 1.494 2.082 2.48 2.915.348.291.626.513.892.677-.802.09-2.14.109-3.055-.615zm1.001-6.44a.306.306 0 0 1 .415-.287.3.3 0 0 1 .113.074.3.3 0 0 1 .086.214c0 .17-.136.307-.308.307a.303.303 0 0 1-.306-.307m3.11 1.596c-.2.081-.4.151-.591.16a1.25 1.25 0 0 1-.798-.254c-.274-.23-.47-.358-.551-.758a1.7 1.7 0 0 1 .015-.588c.07-.327-.007-.537-.238-.727-.188-.156-.426-.199-.689-.199a.6.6 0 0 1-.254-.078.253.253 0 0 1-.114-.358 1 1 0 0 1 .192-.21c.356-.202.767-.136 1.146.016.352.144.618.408 1.001.782.392.451.462.576.685.915.176.264.336.536.446.848.066.194-.02.353-.25.45'
const DEEPSEEK_WHALE_ICON_SVG = `<g transform="scale(4.1666667)"><path d="${DEEPSEEK_WHALE_PATH}" fill="currentColor"/></g>`
const DEEPSEEK_THINKING_STATUSES = new Set(['queued', 'preparing', 'submitted', 'streaming'])
const SLASH_COMMANDS = [
  { command: '/总结', label: '总结当前内容', mode: 'ask', prompt: QUICK_PROMPTS[0][1] },
  { command: '/解释', label: '解释当前内容', mode: 'ask', prompt: QUICK_PROMPTS[1][1] },
  { command: '/改写', label: '改写选区（先看 Diff）', mode: 'edit', operation: '改写' },
  { command: '/精简', label: '精简选区（先看 Diff）', mode: 'edit', operation: '精简' },
  { command: '/扩写', label: '扩写选区（先看 Diff）', mode: 'edit', operation: '扩写' },
  { command: '/捕获', label: '快速捕获（先看 Diff）', mode: 'capture' },
]

// Obsidian adds these surfaces after the HUD in normal use. A CSS z-index
// cannot outrank a browser Top Layer entry, so any newly mounted surface that
// could cover the HUD triggers a cheap hide/show promotion of the manual
// popover. The selector deliberately stays inside Obsidian's own document.
const HUD_COVERING_OVERLAY_SELECTOR = '.modal-container, .menu, .popover, .suggestion-container, .prompt'

function expandHome(value) {
  const input = String(value || '').trim()
  if (input === '~') return os.homedir()
  if (input.startsWith('~/')) return path.join(os.homedir(), input.slice(2))
  return input
}

function normalizeLocalServerUrl(value) {
  const input = String(value || '').trim() || DEFAULT_SETTINGS.serverUrl
  let url
  try {
    url = new URL(input)
  } catch {
    throw new Error('Harness 地址格式无效。')
  }
  const hostname = url.hostname.toLowerCase()
  const loopback = hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]' || hostname === '::1'
  if (url.protocol !== 'http:' || !loopback || url.username || url.password) {
    throw new Error('Harness 地址必须是本机 HTTP 地址（127.0.0.1、localhost 或 ::1）。')
  }
  if ((url.pathname && url.pathname !== '/') || url.search || url.hash) {
    throw new Error('Harness 地址只能包含本机协议、主机和端口，不能附带路径、查询或片段。')
  }
  return url.origin
}

async function readPairingToken(value) {
  const tokenFile = path.resolve(expandHome(value))
  const homeRoot = path.resolve(os.homedir()) + path.sep
  if (!tokenFile.startsWith(homeRoot) || path.basename(tokenFile) !== 'bridge-token') {
    throw new Error('配对令牌必须是当前用户主目录内名为 bridge-token 的文件。')
  }
  let info
  try {
    info = await fs.promises.lstat(tokenFile)
  } catch {
    throw new Error(`未找到 HUD 配对令牌：${tokenFile}`)
  }
  if (!info.isFile() || info.isSymbolicLink()) throw new Error('HUD 配对令牌必须是普通文件，不能是符号链接。')
  if ((info.mode & 0o777) !== 0o600) throw new Error('HUD 配对令牌权限必须为 0600。')
  if (typeof process.getuid === 'function' && info.uid !== process.getuid()) throw new Error('HUD 配对令牌必须由当前用户拥有。')
  if (info.size > 1024) throw new Error('HUD 配对令牌文件异常过大。')
  const token = (await fs.promises.readFile(tokenFile, 'utf8')).trim()
  if (!/^[A-Za-z0-9_-]{32,256}$/.test(token)) throw new Error('HUD 配对令牌格式无效。')
  return { tokenFile, token }
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max)
}

function terminal(status) {
  return status === 'complete' || status === 'error' || status === 'cancelled'
}

function parseCitations(text) {
  const out = []
  const seen = new Set()
  const regex = /\[vault:([^\]\n]+)\]/g
  for (const match of String(text || '').matchAll(regex)) {
    if (seen.has(match[0])) continue
    seen.add(match[0])
    let rest = match[1].trim()
    let startLine
    let endLine
    const line = rest.match(/^(.*?):L(\d{1,7})(?:-L(\d{1,7}))?$/)
    if (line) {
      rest = line[1]
      startLine = Number(line[2])
      endLine = line[3] ? Number(line[3]) : startLine
    }
    let heading
    const hash = rest.indexOf('#')
    if (hash >= 0) {
      heading = rest.slice(hash + 1) || undefined
      rest = rest.slice(0, hash)
    }
    const slash = rest.indexOf('/')
    if (slash <= 0) continue
    out.push({ raw: match[0], vaultName: rest.slice(0, slash), path: rest.slice(slash + 1), heading, startLine, endLine })
  }
  return out
}

function statusText(request, connected, proposal) {
  if (proposal) return 'Diff 已生成，等待确认'
  if (!request) return connected ? '已连接 · 可提问' : '正在连接本机 Harness…'
  if (request.status === 'queued') return '等待 Harness 空闲会话…'
  if (request.status === 'preparing') return '正在附加当前笔记…'
  if (request.status === 'submitted') return '已发送，等待模型…'
  if (request.status === 'streaming') return 'AI 正在回答…'
  if (request.status === 'awaiting_approval') return '等待你确认 Harness 权限…'
  if (request.status === 'complete') return '回答完成'
  if (request.status === 'cancelled') return '已取消'
  return request.error || '请求失败'
}

class DshObsidianHudPlugin extends Plugin {
  async onload() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData())
    try {
      this.settings.serverUrl = normalizeLocalServerUrl(this.settings.serverUrl)
    } catch {
      this.settings.serverUrl = DEFAULT_SETTINGS.serverUrl
    }
    if (!this.settings.hudSize || !Number.isFinite(this.settings.hudSize.width) || !Number.isFinite(this.settings.hudSize.height)) this.settings.hudSize = { ...DEFAULT_SETTINGS.hudSize }
    if (!['ask', 'edit', 'capture'].includes(this.settings.hudMode)) this.settings.hudMode = 'ask'
    if (!EDIT_OPERATIONS.includes(this.settings.hudOperation)) this.settings.hudOperation = '改写'
    this.currentContext = null
    this.lastFingerprint = ''
    this.lastHeartbeatAt = 0
    this.connected = false
    this.syncBusy = false
    this.requestBusy = false
    this.requestStarting = false
    this.activeRequest = null
    this.activeProposal = null
    this.proposalDisposition = ''
    this.approvalError = ''
    this.lastAskSnapshot = null
    this.lastRenderedAnswer = ''
    this.polling = false
    this.drag = null
    this.resize = null
    this.slashIndex = 0
    this.originPath = ''
    this.hudTopLayerObserver = null
    this.hudTopLayerFrame = 0
    this.lastHudShortcutAt = 0

    addIcon(DEEPSEEK_WHALE_ICON_ID, DEEPSEEK_WHALE_ICON_SVG)
    this.mountHud()
    this.ribbonEl = this.addRibbonIcon(DEEPSEEK_WHALE_ICON_ID, '打开 DeepSeek Harness AI HUD', () => this.showHud(true))
    this.ribbonEl && this.ribbonEl.classList.add('dsh-deepseek-whale-ribbon')
    this.addCommand({
      id: 'toggle-dsh-ai-hud',
      name: 'AI HUD：打开/收起',
      hotkeys: [
        { modifiers: ['Mod', 'Shift'], key: 'H' },
        { modifiers: ['Mod', 'Shift'], key: 'Space' },
      ],
      callback: () => this.toggleHudFromShortcut(),
    })
    this.addCommand({
      id: 'ask-current-selection',
      name: 'AI HUD：询问当前选区',
      editorCallback: () => {
        this.showHud(true)
        this.captureAndSync(true).finally(() => this.questionEl && this.questionEl.focus())
      },
    })
    this.addCommand({
      id: 'rewrite-current-selection',
      name: 'AI HUD：改写当前选区（先看 Diff）',
      editorCallback: () => {
        this.setMode('edit', '改写')
        this.showHud(true)
        void this.captureAndSync(true)
      },
    })
    this.addCommand({
      id: 'quick-capture',
      name: 'AI HUD：快速捕获（先看 Diff）',
      callback: () => { this.setMode('capture'); this.showHud(true) },
    })
    this.addCommand({
      id: 'sync-current-note',
      name: 'AI HUD：同步当前笔记上下文',
      callback: () => { void this.captureAndSync(true) },
    })
    this.addSettingTab(new DshHudSettingTab(this.app, this))

    this.registerEvent(this.app.workspace.on('active-leaf-change', () => { void this.captureAndSync(true) }))
    this.registerEvent(this.app.workspace.on('file-open', () => { void this.captureAndSync(true) }))
    this.registerEvent(this.app.workspace.on('layout-change', () => { void this.captureAndSync(false) }))
    this.registerDomEvent(document, 'keydown', (event) => {
      // Obsidian's command registry is the primary shortcut path. Keep this
      // capture listener as a renderer fallback (notably for editor surfaces),
      // with toggleHudFromShortcut() suppressing a duplicate callback from the
      // same physical key event.
      const hotkey = (event.key || '').toLowerCase()
      if ((event.metaKey || event.ctrlKey) && event.shiftKey && (hotkey === 'h' || event.code === 'Space')) {
        event.preventDefault()
        event.stopPropagation()
        this.toggleHudFromShortcut()
      }
      if (event.key === 'Escape'
        && this.hudEl
        && !this.hudEl.classList.contains('dsh-hud-hidden')
        && !document.querySelector(HUD_COVERING_OVERLAY_SELECTOR)
        && this.hudEl.contains(document.activeElement)) this.minimizeHud(true)
    }, true)
    this.registerDomEvent(document, 'mouseup', (event) => {
      window.setTimeout(() => this.handleSelectionMouseUp(event), 0)
    }, true)
    this.registerDomEvent(document, 'mousedown', (event) => {
      if (this.selectionMenuEl && !this.selectionMenuEl.contains(event.target)) this.hideSelectionMenu()
    }, true)
    this.registerDomEvent(window, 'resize', () => this.clampLayout())

    this.registerInterval(window.setInterval(() => {
      if (this.settings.autoSync) void this.captureAndSync(false)
    }, 650))
    this.registerInterval(window.setInterval(() => { void this.pollResult() }, 350))
    window.setTimeout(() => { void this.captureAndSync(true) }, 500)
  }

  onunload() {
    if (this.hudTopLayerFrame) window.cancelAnimationFrame(this.hudTopLayerFrame)
    this.hudTopLayerObserver && this.hudTopLayerObserver.disconnect()
    this.hideHudTopLayer()
    this.hudEl && this.hudEl.remove()
    this.launcherEl && this.launcherEl.remove()
    this.selectionMenuEl && this.selectionMenuEl.remove()
  }

  async saveSettings() {
    await this.saveData(this.settings)
    await this.captureAndSync(true)
  }

  mountHud() {
    const launcher = document.createElement('button')
    launcher.type = 'button'
    launcher.className = 'dsh-hud-launcher'
    launcher.setAttribute('aria-label', '打开 AI HUD')
    launcher.title = '打开 AI HUD（⌘⇧H）'
    const launcherIcon = document.createElement('span')
    launcherIcon.className = 'dsh-deepseek-whale'
    setIcon(launcherIcon, DEEPSEEK_WHALE_ICON_ID)
    launcher.append(launcherIcon, document.createTextNode('AI'))
    launcher.addEventListener('click', () => this.showHud(true))
    document.body.appendChild(launcher)
    this.launcherEl = launcher
    this.launcherIconEl = launcherIcon

    const hud = document.createElement('section')
    hud.className = 'dsh-hud dsh-hud-hidden'
    hud.setAttribute('popover', 'manual')
    hud.setAttribute('role', 'dialog')
    hud.setAttribute('aria-label', 'DeepSeek Harness AI 悬浮问答')
    hud.dataset.topLayer = typeof hud.showPopover === 'function' ? 'popover' : 'z-index-fallback'

    const head = document.createElement('header')
    head.className = 'dsh-hud-head'
    const brand = document.createElement('div')
    brand.className = 'dsh-hud-brand'
    const brandIcon = document.createElement('span')
    brandIcon.className = 'dsh-deepseek-whale'
    setIcon(brandIcon, DEEPSEEK_WHALE_ICON_ID)
    const brandText = document.createElement('div')
    const title = document.createElement('div')
    title.className = 'dsh-hud-title'
    title.textContent = 'AI 笔记工作台'
    const subtitle = document.createElement('div')
    subtitle.className = 'dsh-hud-subtitle'
    subtitle.textContent = '输入 / 查看命令 · ⌘⇧H 开关'
    brandText.append(title, subtitle)
    brand.append(brandIcon, brandText)
    this.brandIconEl = brandIcon
    const headActions = document.createElement('div')
    headActions.className = 'dsh-hud-head-actions'
    const pinButton = this.iconButton('pin', '固定到右侧', () => this.togglePin())
    this.pinButtonEl = pinButton
    headActions.append(
      pinButton,
      this.iconButton('minus', '最小化', () => this.minimizeHud(true)),
      this.iconButton('x', '关闭 HUD', () => this.hideHud()),
    )
    head.append(brand, headActions)
    head.addEventListener('pointerdown', (event) => this.beginDrag(event))

    const modeSwitch = document.createElement('div')
    modeSwitch.className = 'dsh-hud-mode-switch'
    modeSwitch.setAttribute('role', 'tablist')
    this.modeButtons = new Map()
    for (const [mode, label] of [['ask', '问 AI'], ['edit', '编辑选区'], ['capture', '快速捕获']]) {
      const button = document.createElement('button')
      button.type = 'button'
      button.textContent = label
      button.setAttribute('role', 'tab')
      button.addEventListener('click', () => this.setMode(mode))
      this.modeButtons.set(mode, button)
      modeSwitch.appendChild(button)
    }

    const context = document.createElement('div')
    context.className = 'dsh-hud-context'
    const dot = document.createElement('span')
    dot.className = 'dsh-hud-dot'
    const contextText = document.createElement('span')
    contextText.className = 'dsh-hud-context-text'
    contextText.textContent = '等待当前笔记…'
    const count = document.createElement('span')
    count.className = 'dsh-hud-context-count'
    context.append(dot, contextText, count)
    this.contextDotEl = dot
    this.contextTextEl = contextText
    this.contextCountEl = count

    const modeOptions = document.createElement('div')
    modeOptions.className = 'dsh-hud-mode-options'
    this.modeOptionsEl = modeOptions

    const quick = document.createElement('div')
    quick.className = 'dsh-hud-quick'
    this.quickEl = quick
    for (const [label, prompt] of QUICK_PROMPTS) {
      const button = document.createElement('button')
      button.type = 'button'
      button.textContent = label
      button.addEventListener('click', () => {
        this.setMode('ask')
        this.questionEl.value = prompt
        this.updateComposerState()
        this.questionEl.focus()
      })
      quick.appendChild(button)
    }

    const answer = document.createElement('div')
    answer.className = 'dsh-hud-answer'
    const empty = document.createElement('div')
    empty.className = 'dsh-hud-empty'
    empty.textContent = '选区优先；没有选区时使用当前笔记。只有点击发送后，内容才进入 AI 会话。'
    const answerBody = document.createElement('div')
    answerBody.className = 'dsh-hud-answer-body markdown-rendered'
    const resultActions = document.createElement('div')
    resultActions.className = 'dsh-hud-result-actions'
    const citations = document.createElement('div')
    citations.className = 'dsh-hud-citations'
    const proposal = document.createElement('div')
    proposal.className = 'dsh-hud-proposal-wrap'
    const approval = document.createElement('div')
    approval.className = 'dsh-hud-approval-wrap'
    answer.append(empty, answerBody, citations, approval, proposal, resultActions)
    this.answerEmptyEl = empty
    this.answerBodyEl = answerBody
    this.resultActionsEl = resultActions
    this.citationsEl = citations
    this.approvalEl = approval
    this.proposalEl = proposal

    const composer = document.createElement('div')
    composer.className = 'dsh-hud-composer'
    const composerWrap = document.createElement('div')
    composerWrap.className = 'dsh-hud-composer-wrap'
    const textarea = document.createElement('textarea')
    textarea.rows = 3
    textarea.maxLength = 8000
    textarea.placeholder = '询问当前笔记或选区…'
    textarea.addEventListener('keydown', (event) => {
      const matches = this.slashMatches()
      if (matches.length && event.key === 'ArrowDown') {
        event.preventDefault()
        this.slashIndex = (this.slashIndex + 1) % matches.length
        this.renderSlashMenu()
        return
      }
      if (matches.length && event.key === 'ArrowUp') {
        event.preventDefault()
        this.slashIndex = (this.slashIndex - 1 + matches.length) % matches.length
        this.renderSlashMenu()
        return
      }
      if (matches.length && event.key === 'Enter' && !(event.metaKey || event.ctrlKey || event.shiftKey)) {
        event.preventDefault()
        this.runSlashCommand(matches[this.slashIndex])
        return
      }
      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault()
        void this.ask()
      }
    })
    const composerFoot = document.createElement('div')
    composerFoot.className = 'dsh-hud-composer-foot'
    const status = document.createElement('span')
    status.className = 'dsh-hud-status'
    status.textContent = '正在连接本机 Harness…'
    const send = document.createElement('button')
    send.type = 'button'
    send.className = 'dsh-hud-send'
    send.textContent = '发送 ↵'
    send.addEventListener('click', () => { void this.ask() })
    textarea.addEventListener('input', () => { this.slashIndex = 0; this.renderSlashMenu(); this.updateComposerState() })
    send.disabled = true
    const slashMenu = document.createElement('div')
    slashMenu.className = 'dsh-hud-slash-menu dsh-hud-slash-hidden'
    this.slashMenuEl = slashMenu
    composerWrap.append(textarea, slashMenu)
    composerFoot.append(status, send)
    composer.append(composerWrap, composerFoot)
    this.questionEl = textarea
    this.statusEl = status
    this.sendEl = send

    const resizeHandle = document.createElement('button')
    resizeHandle.type = 'button'
    resizeHandle.className = 'dsh-hud-resize'
    resizeHandle.title = '拖动调整 HUD 大小'
    resizeHandle.setAttribute('aria-label', '调整 HUD 大小')
    resizeHandle.addEventListener('pointerdown', (event) => this.beginResize(event))

    hud.append(head, modeSwitch, context, modeOptions, quick, answer, composer, resizeHandle)
    document.body.appendChild(hud)
    this.hudEl = hud
    this.watchHudTopLayer()

    this.applyStoredLayout()
    this.setMode(this.settings.hudMode, this.settings.hudOperation, false)
    this.registerDomEvent(document, 'pointermove', (event) => this.dragMove(event))
    this.registerDomEvent(document, 'pointerup', () => this.endPointerInteraction())

    this.mountSelectionMenu()
  }

  hudIsVisible() {
    return !!this.hudEl && !this.hudEl.classList.contains('dsh-hud-hidden')
  }

  hudIsPopoverOpen() {
    if (!this.hudEl || typeof this.hudEl.matches !== 'function') return false
    try {
      return this.hudEl.matches(':popover-open')
    } catch {
      return false
    }
  }

  captureExternalFocus() {
    const element = document.activeElement
    if (!element || element === document.body || !element.isConnected || (this.hudEl && this.hudEl.contains(element))) return null
    const snapshot = { element }
    try {
      if (Number.isFinite(element.selectionStart) && Number.isFinite(element.selectionEnd)) {
        snapshot.selectionStart = element.selectionStart
        snapshot.selectionEnd = element.selectionEnd
        snapshot.selectionDirection = element.selectionDirection
      }
    } catch {
      // Some input types do not expose a selectable text range.
    }
    return snapshot
  }

  restoreExternalFocus(snapshot) {
    const element = snapshot && snapshot.element
    if (!element || !element.isConnected || typeof element.focus !== 'function') return
    try {
      element.focus({ preventScroll: true })
      if (Number.isFinite(snapshot.selectionStart) && typeof element.setSelectionRange === 'function') {
        element.setSelectionRange(snapshot.selectionStart, snapshot.selectionEnd, snapshot.selectionDirection || 'none')
      }
    } catch {
      // A surface may close between the observer callback and the promotion.
    }
  }

  nodeUsesBrowserTopLayer(node) {
    if (!node || node.nodeType !== 1) return false
    try {
      return (typeof node.matches === 'function' && node.matches('dialog[open], [popover]:popover-open'))
        || (typeof node.querySelector === 'function' && !!node.querySelector('dialog[open], [popover]:popover-open'))
    } catch {
      return false
    }
  }

  promoteHudToTopLayer(force = false) {
    if (!this.hudIsVisible() || !this.hudEl || typeof this.hudEl.showPopover !== 'function') return
    const focusSnapshot = force ? this.captureExternalFocus() : null
    try {
      if (force && this.hudIsPopoverOpen() && typeof this.hudEl.hidePopover === 'function') this.hudEl.hidePopover()
      if (!this.hudIsPopoverOpen()) this.hudEl.showPopover()
      this.hudEl.dataset.topLayerActive = this.hudIsPopoverOpen() ? 'true' : 'false'
    } catch (error) {
      // Older Electron builds fall back to the maximum safe CSS layer. The
      // HUD remains usable rather than failing plugin startup.
      this.hudEl.dataset.topLayer = 'z-index-fallback'
      this.hudEl.dataset.topLayerActive = 'false'
      console.warn('DeepSeek Harness AI HUD: Top Layer fallback', error)
    } finally {
      this.restoreExternalFocus(focusSnapshot)
    }
  }

  hideHudTopLayer() {
    if (!this.hudEl) return
    try {
      if (this.hudIsPopoverOpen() && typeof this.hudEl.hidePopover === 'function') this.hudEl.hidePopover()
    } catch {
      // Removing the element during Obsidian shutdown is sufficient.
    }
    this.hudEl.dataset.topLayerActive = 'false'
  }

  watchHudTopLayer() {
    if (!this.hudEl || typeof MutationObserver !== 'function') return
    this.hudTopLayerObserver = new MutationObserver((records) => {
      if (!this.hudIsVisible()) return
      let forcePromotion = false
      const coveringSurfaceAdded = records.some((record) => Array.from(record.addedNodes || []).some((node) => {
        if (!node || node.nodeType !== 1 || this.hudEl.contains(node)) return false
        const covering = (typeof node.matches === 'function' && node.matches(HUD_COVERING_OVERLAY_SELECTOR))
          || (typeof node.querySelector === 'function' && !!node.querySelector(HUD_COVERING_OVERLAY_SELECTOR))
        if (covering && this.nodeUsesBrowserTopLayer(node)) forcePromotion = true
        return covering
      }))
      if (!coveringSurfaceAdded) return
      if (this.hudTopLayerFrame) window.cancelAnimationFrame(this.hudTopLayerFrame)
      this.hudTopLayerFrame = window.requestAnimationFrame(() => {
        this.hudTopLayerFrame = 0
        // A normal Obsidian modal remains below an already-open popover. Only
        // reinsert the HUD when the competing surface itself entered the
        // browser Top Layer; otherwise avoid disturbing its keyboard focus.
        this.promoteHudToTopLayer(forcePromotion)
      })
    })
    this.hudTopLayerObserver.observe(document.body, { childList: true, subtree: true })
  }

  iconButton(icon, title, handler) {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'dsh-hud-icon-btn'
    button.title = title
    button.setAttribute('aria-label', title)
    setIcon(button, icon)
    button.addEventListener('click', (event) => {
      event.stopPropagation()
      handler()
    })
    return button
  }

  mountSelectionMenu() {
    const menu = document.createElement('div')
    menu.className = 'dsh-selection-ai-menu dsh-selection-ai-menu-hidden'
    menu.setAttribute('role', 'toolbar')
    menu.setAttribute('aria-label', '选区 AI 操作')
    for (const [label, action] of [['问 AI', 'ask'], ['改写', 'rewrite'], ['精简', 'condense'], ['解释', 'explain']]) {
      const button = document.createElement('button')
      button.type = 'button'
      button.textContent = label
      button.addEventListener('mousedown', (event) => event.preventDefault())
      button.addEventListener('click', () => { void this.runSelectionAction(action) })
      menu.appendChild(button)
    }
    document.body.appendChild(menu)
    this.selectionMenuEl = menu
  }

  handleSelectionMouseUp(event) {
    if (!this.settings.showOnSelection || !this.selectionMenuEl) return
    const target = event.target
    if (target && target.closest && target.closest('.dsh-hud, .dsh-selection-ai-menu, .modal-container')) return
    const context = this.captureContext()
    this.currentContext = context
    if (!context || !context.selectionText.trim()) {
      this.hideSelectionMenu()
      return
    }
    const browserSelection = window.getSelection ? window.getSelection() : null
    const rect = browserSelection && browserSelection.rangeCount
      ? browserSelection.getRangeAt(0).getBoundingClientRect()
      : null
    const x = rect && rect.width ? rect.left + rect.width / 2 : event.clientX
    const y = rect && rect.height ? rect.top - 44 : event.clientY - 44
    this.selectionMenuEl.style.left = `${Math.round(clamp(x - 125, 8, Math.max(8, window.innerWidth - 260)))}px`
    this.selectionMenuEl.style.top = `${Math.round(clamp(y, 8, Math.max(8, window.innerHeight - 44)))}px`
    this.selectionMenuEl.classList.remove('dsh-selection-ai-menu-hidden')
    void this.captureAndSync(true)
  }

  hideSelectionMenu() {
    this.selectionMenuEl && this.selectionMenuEl.classList.add('dsh-selection-ai-menu-hidden')
  }

  async runSelectionAction(action) {
    this.hideSelectionMenu()
    await this.captureAndSync(true)
    this.showHud(false)
    if (action === 'ask') {
      this.setMode('ask')
      this.questionEl.value = ''
      this.updateComposerState()
      this.questionEl.focus()
      return
    }
    if (action === 'explain') {
      this.setMode('ask')
      this.questionEl.value = '请解释当前选区，保留关键概念、限定条件，并指出需要核对之处。'
    } else {
      this.setMode('edit', action === 'condense' ? '精简' : '改写')
      this.questionEl.value = ''
    }
    this.updateComposerState()
    await this.ask()
  }

  setMode(mode, operation, persist = true) {
    const nextMode = ['ask', 'edit', 'capture'].includes(mode) ? mode : 'ask'
    this.settings.hudMode = nextMode
    if (operation && EDIT_OPERATIONS.includes(operation)) this.settings.hudOperation = operation
    if (this.modeButtons) {
      for (const [value, button] of this.modeButtons) {
        button.classList.toggle('is-active', value === nextMode)
        button.setAttribute('aria-selected', String(value === nextMode))
      }
    }
    if (this.quickEl) this.quickEl.classList.toggle('dsh-hud-control-hidden', nextMode !== 'ask')
    if (this.modeOptionsEl) {
      this.modeOptionsEl.replaceChildren()
      this.modeOptionsEl.classList.toggle('dsh-hud-control-hidden', nextMode === 'ask')
      if (nextMode === 'edit') {
        const label = document.createElement('label')
        label.textContent = '操作'
        const select = document.createElement('select')
        for (const item of EDIT_OPERATIONS) {
          const option = document.createElement('option')
          option.value = item
          option.textContent = item
          select.appendChild(option)
        }
        select.value = this.settings.hudOperation
        select.addEventListener('change', () => { this.settings.hudOperation = select.value; void this.saveData(this.settings) })
        const selection = document.createElement('span')
        const hasSelection = !!(this.currentContext && this.currentContext.selectionText.trim())
        selection.className = hasSelection ? 'dsh-hud-selection-ok' : 'dsh-hud-selection-missing'
        selection.textContent = hasSelection ? '已锁定选区' : '请先选择文字'
        this.modeOptionsEl.append(label, select, selection)
      } else if (nextMode === 'capture') {
        const label = document.createElement('label')
        label.textContent = '目标'
        const input = document.createElement('input')
        input.value = this.settings.capturePath
        input.placeholder = DEFAULT_SETTINGS.capturePath
        input.addEventListener('change', () => { this.settings.capturePath = input.value.trim() || DEFAULT_SETTINGS.capturePath; void this.saveData(this.settings) })
        this.modeOptionsEl.append(label, input)
      }
    }
    if (this.questionEl) {
      this.questionEl.placeholder = nextMode === 'edit'
        ? '可选：补充改写要求；留空则按所选操作执行…'
        : nextMode === 'capture' ? '记录灵感、待办或当前选区…' : '询问当前笔记或选区…（输入 / 查看命令）'
    }
    if (this.sendEl) this.sendEl.textContent = nextMode === 'ask' ? '发送 ↵' : '生成 Diff'
    this.updateComposerState()
    if (persist) void this.saveData(this.settings)
  }

  updateComposerState() {
    if (!this.sendEl || !this.questionEl) return
    const context = this.captureContext()
    const hasSelection = !!(context && context.selectionText.trim())
    const selectionStatus = this.modeOptionsEl && this.modeOptionsEl.querySelector('.dsh-hud-selection-ok, .dsh-hud-selection-missing')
    if (selectionStatus) {
      selectionStatus.className = hasSelection ? 'dsh-hud-selection-ok' : 'dsh-hud-selection-missing'
      selectionStatus.textContent = hasSelection ? '已锁定选区' : '请先选择文字'
    }
    this.sendEl.disabled = this.requestBusy || (this.settings.hudMode === 'edit' ? !hasSelection : !this.questionEl.value.trim())
  }

  slashMatches() {
    if (!this.questionEl) return []
    const value = this.questionEl.value
    const query = value.trim().split(/\s/, 1)[0]
    if (!query.startsWith('/') || value.includes('\n')) return []
    return SLASH_COMMANDS.filter((item) => item.command.startsWith(query))
  }

  renderSlashMenu() {
    if (!this.slashMenuEl) return
    const matches = this.slashMatches()
    if (this.slashIndex >= matches.length) this.slashIndex = 0
    this.slashMenuEl.replaceChildren()
    this.slashMenuEl.classList.toggle('dsh-hud-slash-hidden', !matches.length)
    for (const [index, command] of matches.entries()) {
      const button = document.createElement('button')
      button.type = 'button'
      button.classList.toggle('is-active', index === this.slashIndex)
      const code = document.createElement('code')
      code.textContent = command.command
      const label = document.createElement('span')
      label.textContent = command.label
      button.append(code, label)
      button.addEventListener('mouseenter', () => { this.slashIndex = index; this.renderSlashMenu() })
      button.addEventListener('click', () => this.runSlashCommand(command))
      this.slashMenuEl.appendChild(button)
    }
  }

  runSlashCommand(command) {
    if (!command) return
    this.setMode(command.mode || 'ask', command.operation)
    this.questionEl.value = command.prompt || (command.mode === 'capture' && this.currentContext ? this.currentContext.selectionText : '') || ''
    this.renderSlashMenu()
    this.updateComposerState()
    this.questionEl.focus()
  }

  toggleHud() {
    if (!this.hudEl || this.hudEl.classList.contains('dsh-hud-hidden')) this.showHud(true)
    else if (this.hudEl.classList.contains('dsh-hud-minimized')) this.minimizeHud(false)
    else this.minimizeHud(true)
  }

  toggleHudFromShortcut() {
    const now = Date.now()
    if (now - this.lastHudShortcutAt < 250) return
    this.lastHudShortcutAt = now
    this.toggleHud()
  }

  showHud(focus) {
    if (!this.hudEl) return
    this.hudEl.classList.remove('dsh-hud-hidden', 'dsh-hud-minimized')
    this.promoteHudToTopLayer(true)
    this.applyStoredLayout()
    this.launcherEl && this.launcherEl.classList.add('dsh-hud-launcher-hidden')
    if (focus) window.setTimeout(() => this.questionEl && this.questionEl.focus(), 0)
    void this.captureAndSync(false)
  }

  hideHud() {
    this.hideHudTopLayer()
    this.hudEl && this.hudEl.classList.add('dsh-hud-hidden')
    this.launcherEl && this.launcherEl.classList.remove('dsh-hud-launcher-hidden')
  }

  minimizeHud(value) {
    if (!this.hudEl) return
    this.hudEl.classList.toggle('dsh-hud-minimized', value)
    if (value) {
      this.hudEl.style.width = ''
      this.hudEl.style.height = ''
    } else {
      this.applyStoredLayout()
    }
  }

  beginDrag(event) {
    if (this.settings.hudPinned) return
    if (event.target.closest('button,input,textarea,select')) return
    const rect = this.hudEl.getBoundingClientRect()
    this.drag = { dx: event.clientX - rect.left, dy: event.clientY - rect.top }
    this.applyPosition(rect.left, rect.top)
  }

  dragMove(event) {
    if (!this.hudEl) return
    if (this.resize) {
      const width = clamp(this.resize.width + event.clientX - this.resize.x, 340, Math.max(340, window.innerWidth - 16))
      const height = clamp(this.resize.height + event.clientY - this.resize.y, 420, Math.max(420, window.innerHeight - 16))
      this.settings.hudSize = { width: Math.round(width), height: Math.round(height) }
      this.hudEl.style.width = `${Math.round(width)}px`
      this.hudEl.style.height = `${Math.round(height)}px`
      this.clampLayout()
      return
    }
    if (!this.drag) return
    const width = this.hudEl.offsetWidth || 390
    const height = this.hudEl.offsetHeight || 600
    this.applyPosition(
      clamp(event.clientX - this.drag.dx, 8, Math.max(8, window.innerWidth - width - 8)),
      clamp(event.clientY - this.drag.dy, 8, Math.max(8, window.innerHeight - height - 8)),
    )
  }

  applyPosition(x, y) {
    if (!this.hudEl) return
    this.hudEl.style.left = `${Math.round(x)}px`
    this.hudEl.style.top = `${Math.round(y)}px`
    this.hudEl.style.right = 'auto'
    this.hudEl.style.bottom = 'auto'
  }

  beginResize(event) {
    if (!this.hudEl) return
    const rect = this.hudEl.getBoundingClientRect()
    this.resize = { x: event.clientX, y: event.clientY, width: rect.width, height: rect.height }
    event.preventDefault()
    event.stopPropagation()
  }

  endPointerInteraction() {
    if ((!this.drag && !this.resize) || !this.hudEl) return
    this.drag = null
    this.resize = null
    const rect = this.hudEl.getBoundingClientRect()
    this.settings.hudPosition = { x: Math.round(rect.left), y: Math.round(rect.top) }
    this.settings.hudSize = { width: Math.round(rect.width), height: Math.round(rect.height) }
    void this.saveData(this.settings)
  }

  applyStoredLayout() {
    if (!this.hudEl || this.hudEl.classList.contains('dsh-hud-minimized')) return
    const size = this.settings.hudSize || DEFAULT_SETTINGS.hudSize
    const width = clamp(Number(size.width) || 390, 340, Math.max(340, window.innerWidth - 16))
    const height = clamp(Number(size.height) || 610, 420, Math.max(420, window.innerHeight - 16))
    this.settings.hudSize = { width: Math.round(width), height: Math.round(height) }
    this.hudEl.style.width = `${Math.round(width)}px`
    this.hudEl.style.height = `${Math.round(height)}px`
    this.hudEl.classList.toggle('dsh-hud-pinned', !!this.settings.hudPinned)
    if (this.pinButtonEl) {
      this.pinButtonEl.classList.toggle('dsh-hud-icon-active', !!this.settings.hudPinned)
      this.pinButtonEl.title = this.settings.hudPinned ? '取消固定' : '固定到右侧'
    }
    const stored = this.settings.hudPosition
    const y = stored && Number.isFinite(stored.y) ? clamp(stored.y, 8, Math.max(8, window.innerHeight - height - 8)) : 24
    if (this.settings.hudPinned) {
      this.hudEl.style.right = '12px'
      this.hudEl.style.left = 'auto'
      this.hudEl.style.bottom = 'auto'
      this.hudEl.style.top = `${Math.round(y)}px`
    } else if (stored && Number.isFinite(stored.x) && Number.isFinite(stored.y)) {
      this.applyPosition(
        clamp(stored.x, 8, Math.max(8, window.innerWidth - width - 8)),
        y,
      )
    }
  }

  togglePin() {
    if (!this.hudEl) return
    const rect = this.hudEl.getBoundingClientRect()
    this.settings.hudPinned = !this.settings.hudPinned
    this.settings.hudPosition = { x: Math.round(rect.left), y: Math.round(rect.top) }
    this.applyStoredLayout()
    void this.saveData(this.settings)
  }

  clampLayout() {
    if (!this.hudEl || this.hudEl.classList.contains('dsh-hud-minimized')) return
    const rect = this.hudEl.getBoundingClientRect()
    this.settings.hudSize = {
      width: Math.round(clamp(rect.width, 340, Math.max(340, window.innerWidth - 16))),
      height: Math.round(clamp(rect.height, 420, Math.max(420, window.innerHeight - 16))),
    }
    this.settings.hudPosition = {
      x: Math.round(clamp(rect.left, 8, Math.max(8, window.innerWidth - this.settings.hudSize.width - 8))),
      y: Math.round(clamp(rect.top, 8, Math.max(8, window.innerHeight - this.settings.hudSize.height - 8))),
    }
    this.applyStoredLayout()
  }

  captureContext() {
    const file = this.app.workspace.getActiveFile()
    if (!file) return null
    const view = this.app.workspace.getActiveViewOfType(MarkdownView)
    const editor = view && view.file && view.file.path === file.path ? view.editor : null
    const selectionText = editor ? editor.getSelection() : ''
    const from = editor ? editor.getCursor('from') : { line: 0, ch: 0 }
    const to = editor ? editor.getCursor('to') : from
    return {
      deviceId: 'obsidian-desktop',
      source: 'obsidian',
      vaultName: this.app.vault.getName(),
      path: file.path,
      title: file.basename,
      selectionText,
      startLine: Math.min(from.line, to.line) + 1,
      endLine: Math.max(from.line, to.line) + 1,
      _from: from,
      _to: to,
    }
  }

  contextPayload(context) {
    if (!context) return null
    return {
      deviceId: context.deviceId,
      source: context.source,
      vaultName: context.vaultName,
      path: context.path,
      title: context.title,
      selectionText: context.selectionText,
      startLine: context.startLine,
      endLine: context.endLine,
    }
  }

  async captureAndSync(force) {
    const context = this.captureContext()
    this.currentContext = context
    this.renderContext(context)
    if (!context || !this.settings.autoSync || this.syncBusy) return
    const fingerprint = JSON.stringify(this.contextPayload(context))
    const now = Date.now()
    if (!force && fingerprint === this.lastFingerprint && now - this.lastHeartbeatAt < 5000) return
    this.syncBusy = true
    try {
      const result = await this.bridgeRequest('/obsidian-workbench/bridge/external-context', 'POST', this.contextPayload(context))
      this.connected = !!result.ok
      if (result.ok) {
        this.lastFingerprint = fingerprint
        this.lastHeartbeatAt = now
      }
    } catch (error) {
      this.connected = false
      this.setStatus(String(error && error.message ? error.message : error))
    } finally {
      this.syncBusy = false
      this.renderContext(context)
    }
  }

  renderContext(context) {
    if (!this.contextTextEl) return
    this.contextDotEl.classList.toggle('dsh-hud-dot-on', !!context && this.connected)
    if (!context) {
      this.contextTextEl.textContent = '没有活动 Markdown 笔记'
      this.contextCountEl.textContent = ''
      return
    }
    this.contextTextEl.textContent = `${context.selectionText.trim() ? '当前选区' : '当前笔记'} · ${context.title}`
    this.contextTextEl.title = `${context.vaultName}/${context.path}`
    this.contextCountEl.textContent = context.selectionText.trim() ? `${Array.from(context.selectionText).length} 字` : ''
    if (!this.activeRequest) this.setStatus(statusText(null, this.connected, this.activeProposal))
    this.updateComposerState()
  }

  async bridgeRequest(route, method, body) {
    const { token } = await readPairingToken(this.settings.tokenPath)
    const base = normalizeLocalServerUrl(this.settings.serverUrl)
    const options = {
      url: base + route,
      method,
      headers: { authorization: `Bearer ${token}` },
      throw: false,
    }
    if (body !== undefined) {
      options.contentType = 'application/json'
      options.body = JSON.stringify(body)
    }
    const response = await requestUrl(options)
    const result = response.json
    if (response.status < 200 || response.status >= 300 || !result || result.ok === false) {
      throw new Error((result && result.message) || `Harness HTTP ${response.status}`)
    }
    return result
  }

  async testConnection() {
    const context = this.captureContext()
    if (!context) throw new Error('请先打开一篇 Markdown 笔记。')
    const result = await this.bridgeRequest('/obsidian-workbench/bridge/external-context', 'POST', this.contextPayload(context))
    this.connected = !!result.ok
    this.renderContext(context)
    return result
  }

  async ask() {
    const typedQuestion = this.questionEl && this.questionEl.value.trim()
    const question = this.settings.hudMode === 'edit' ? typedQuestion || `${this.settings.hudOperation}当前选区。` : typedQuestion
    if (!question || this.requestBusy) return
    const context = this.captureContext()
    if (!context) {
      new Notice('请先打开一篇 Markdown 笔记。')
      return
    }
    if (this.settings.hudMode === 'edit' && !context.selectionText.trim()) {
      new Notice('AI 编辑需要先在当前笔记中选择文字。')
      return
    }
    this.requestStarting = true
    this.requestBusy = true
    this.sendEl.disabled = true
    this.lastAskSnapshot = context
    this.lastRenderedAnswer = ''
    this.activeProposal = null
    this.proposalDisposition = ''
    this.approvalError = ''
    this.answerBodyEl.empty()
    this.answerEmptyEl.textContent = question
    this.answerEmptyEl.classList.add('dsh-hud-question')
    this.resultActionsEl.empty()
    this.citationsEl.replaceChildren()
    this.approvalEl.replaceChildren()
    this.proposalEl.replaceChildren()
    this.setStatus('正在建立本机请求…')
    try {
      await this.captureAndSync(true)
      const result = await this.bridgeRequest('/obsidian-workbench/bridge/external-ask', 'POST', {
        question,
        context: this.contextPayload(context),
        intent: this.settings.hudMode,
        ...(this.settings.hudMode === 'edit' ? { operation: this.settings.hudOperation, ...(typedQuestion ? { customInstruction: typedQuestion } : {}) } : {}),
        ...(this.settings.hudMode === 'capture' ? { capturePath: this.settings.capturePath } : {}),
      })
      this.activeRequest = result.request
      this.activeProposal = result.proposal || null
      this.questionEl.value = ''
      this.renderSlashMenu()
      this.renderProposal()
      this.renderApproval()
      this.setStatus(statusText(this.activeRequest, this.connected, this.activeProposal))
      if (terminal(this.activeRequest.status)) this.renderResultActions()
    } catch (error) {
      this.activeRequest = {
        id: 'local-error', intent: this.settings.hudMode, status: 'error', question, partialText: '', responseText: '',
        error: String(error && error.message ? error.message : error),
      }
      this.setStatus(this.activeRequest.error)
      this.renderResultActions()
    } finally {
      this.requestStarting = false
      this.requestBusy = false
      this.syncThinkingState()
      this.updateComposerState()
    }
  }

  async pollResult() {
    if (this.polling || !this.activeRequest || terminal(this.activeRequest.status) || this.activeRequest.id === 'local-error') return
    this.polling = true
    try {
      const id = encodeURIComponent(this.activeRequest.id)
      const result = await this.bridgeRequest(`/obsidian-workbench/bridge/external-result?id=${id}`, 'GET')
      this.activeRequest = result.request
      if (result.proposal) this.activeProposal = result.proposal
      this.renderApproval()
      this.setStatus(statusText(this.activeRequest, this.connected, this.activeProposal))
      const answer = this.activeRequest.responseText || this.activeRequest.partialText || ''
      if (answer && answer !== this.lastRenderedAnswer) {
        this.lastRenderedAnswer = answer
        this.answerEmptyEl.classList.add('dsh-hud-question')
        this.answerBodyEl.empty()
        await MarkdownRenderer.render(this.app, answer, this.answerBodyEl, this.currentContext ? this.currentContext.path : '', this)
        this.renderCitations(answer)
        this.answerElScrollToEnd()
      }
      if (this.activeProposal) this.renderProposal()
      if (terminal(this.activeRequest.status) || this.activeProposal) this.renderResultActions()
    } catch (error) {
      this.setStatus(String(error && error.message ? error.message : error))
    } finally {
      this.polling = false
    }
  }

  answerElScrollToEnd() {
    if (!this.answerBodyEl || !this.answerBodyEl.parentElement) return
    const scroller = this.answerBodyEl.parentElement
    if (scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 96) scroller.scrollTop = scroller.scrollHeight
  }

  renderResultActions() {
    this.resultActionsEl.empty()
    const answer = this.activeRequest && (this.activeRequest.responseText || this.activeRequest.partialText)
    if (answer) {
      this.resultActionsEl.append(
        this.textButton('复制', async () => {
          await navigator.clipboard.writeText(answer)
          new Notice('AI 回答已复制。')
        }),
      )
    }
    this.resultActionsEl.append(this.textButton('新问题', () => {
      this.activeRequest = null
      this.activeProposal = null
      this.proposalDisposition = ''
      this.approvalError = ''
      this.lastRenderedAnswer = ''
      this.answerEmptyEl.textContent = '选区优先；没有选区时使用当前笔记。只有点击发送后，内容才进入 AI 会话。'
      this.answerEmptyEl.classList.remove('dsh-hud-question')
      this.answerBodyEl.empty()
      this.citationsEl.replaceChildren()
      this.approvalEl.replaceChildren()
      this.proposalEl.replaceChildren()
      this.resultActionsEl.empty()
      this.setStatus(statusText(null, this.connected, null))
      this.questionEl.focus()
    }))
  }

  renderCitations(answer) {
    if (!this.citationsEl) return
    this.citationsEl.replaceChildren()
    const citations = parseCitations(answer)
    if (!citations.length) return
    const title = document.createElement('div')
    title.className = 'dsh-hud-citations-title'
    title.textContent = '引用来源'
    this.citationsEl.appendChild(title)
    for (const citation of citations) {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'dsh-hud-citation'
      const icon = document.createElement('span')
      icon.textContent = '↗'
      const label = document.createElement('span')
      label.textContent = `${citation.vaultName}/${citation.path}${citation.startLine ? ` L${citation.startLine}` : ''}`
      button.append(icon, label)
      button.addEventListener('click', () => { void this.openCitation(citation) })
      this.citationsEl.appendChild(button)
    }
    if (this.originPath) this.citationsEl.appendChild(this.textButton('← 返回原笔记', () => this.returnToOrigin()))
  }

  async openCitation(citation) {
    if (citation.vaultName !== this.app.vault.getName()) {
      new Notice(`引用属于其他 Vault：${citation.vaultName}`)
      return
    }
    const current = this.app.workspace.getActiveFile()
    if (current) this.originPath = current.path
    const link = citation.heading ? `${citation.path}#${citation.heading}` : citation.path
    await this.app.workspace.openLinkText(link, current ? current.path : '', false)
    if (citation.startLine) {
      const view = this.app.workspace.getActiveViewOfType(MarkdownView)
      if (view && view.editor) {
        const line = Math.max(0, citation.startLine - 1)
        view.editor.setCursor({ line, ch: 0 })
        view.editor.scrollIntoView({ from: { line, ch: 0 }, to: { line: Math.max(line, (citation.endLine || citation.startLine) - 1), ch: 0 } }, true)
      }
    }
    this.renderCitations(this.lastRenderedAnswer)
  }

  async returnToOrigin() {
    if (!this.originPath) return
    const target = this.originPath
    this.originPath = ''
    await this.app.workspace.openLinkText(target, '', false)
    this.renderCitations(this.lastRenderedAnswer)
  }

  renderApproval() {
    if (!this.approvalEl) return
    this.approvalEl.replaceChildren()
    const approval = this.activeRequest && this.activeRequest.approval
    if (!approval || approval.status !== 'pending') return

    const card = document.createElement('div')
    card.className = 'dsh-hud-approval'
    card.dataset.approvalId = approval.id
    card.setAttribute('role', 'group')
    card.setAttribute('aria-label', 'Harness 权限确认')

    const head = document.createElement('div')
    head.className = 'dsh-hud-approval-head'
    const state = document.createElement('strong')
    state.textContent = '等待权限确认'
    const tool = document.createElement('code')
    tool.textContent = approval.toolName || 'Harness 工具'
    head.append(state, tool)

    const reason = document.createElement('div')
    reason.className = 'dsh-hud-approval-reason'
    reason.textContent = approval.reason || `Harness 请求执行 ${approval.toolName || '受保护操作'}。`

    const note = document.createElement('div')
    note.className = 'dsh-hud-approval-note'
    note.textContent = '“允许一次”只放行本次请求；拒绝后该操作不会执行。'
    card.append(head, reason, note)

    if (this.approvalError) {
      const error = document.createElement('div')
      error.className = 'dsh-hud-approval-error'
      error.textContent = this.approvalError
      card.appendChild(error)
    }

    const actions = document.createElement('div')
    actions.className = 'dsh-hud-approval-actions'
    const reject = this.textButton('拒绝', () => this.actOnApproval('reject'), this.requestBusy)
    const allow = this.textButton('允许一次', () => this.actOnApproval('allow_once'), this.requestBusy)
    allow.classList.add('dsh-hud-approval-allow')
    actions.append(reject, allow)
    card.appendChild(actions)
    this.approvalEl.appendChild(card)
  }

  async actOnApproval(action) {
    const approval = this.activeRequest && this.activeRequest.approval
    if (!this.activeRequest || !approval || approval.status !== 'pending' || this.requestBusy) return
    this.requestBusy = true
    this.approvalError = ''
    this.renderApproval()
    this.updateComposerState()
    try {
      const result = await this.bridgeRequest('/obsidian-workbench/bridge/external-approval', 'POST', {
        request_id: this.activeRequest.id,
        approval_id: approval.id,
        action,
      })
      this.activeRequest = result.request
      this.renderApproval()
      this.setStatus(action === 'allow_once' ? '已允许一次，AI 继续执行…' : '已拒绝，AI 正在结束本次操作…')
      new Notice(action === 'allow_once' ? '已仅允许本次 Harness 操作。' : '已拒绝本次 Harness 操作。')
    } catch (error) {
      this.approvalError = String(error && error.message ? error.message : error)
      this.renderApproval()
      this.setStatus(this.approvalError)
    } finally {
      this.requestBusy = false
      this.renderApproval()
      this.updateComposerState()
    }
  }

  renderProposal(message) {
    if (!this.proposalEl) return
    this.proposalEl.replaceChildren()
    const proposal = this.activeProposal
    if (!proposal) return
    const card = document.createElement('div')
    card.className = 'dsh-hud-proposal'
    card.dataset.proposalMode = proposal.mode
    card.dataset.proposalState = this.proposalDisposition || 'pending'
    const head = document.createElement('div')
    head.className = 'dsh-hud-proposal-head'
    const reason = document.createElement('strong')
    reason.textContent = proposal.reason || '修改建议'
    const target = document.createElement('span')
    const modeLabel = proposal.mode === 'create' ? '新建笔记' : proposal.mode === 'append' ? '追加到笔记' : '替换选区'
    target.textContent = `${modeLabel} · ${proposal.path}`
    head.append(reason, target)
    const notice = document.createElement('div')
    notice.className = 'dsh-hud-proposal-note'
    notice.textContent = proposal.mode === 'replace' ? '只有点击“确认写入”才会替换选区。' : '只有点击“确认写入”才会创建或追加笔记。'
    const diff = document.createElement('div')
    diff.className = 'dsh-hud-diff'
    if (proposal.mode === 'replace') {
      for (const line of String(proposal.oldText || '').split('\n')) {
        const row = document.createElement('div')
        row.className = 'dsh-hud-diff-line dsh-hud-diff-del'
        row.textContent = `− ${line}`
        diff.appendChild(row)
      }
    }
    for (const line of String(proposal.newText || '').split('\n')) {
      const row = document.createElement('div')
      row.className = 'dsh-hud-diff-line dsh-hud-diff-add'
      row.textContent = `+ ${line}`
      diff.appendChild(row)
    }
    card.append(head, notice, diff)
    if (message || this.proposalDisposition) {
      const status = document.createElement('div')
      status.className = this.proposalDisposition === 'accepted' ? 'dsh-hud-proposal-success' : 'dsh-hud-proposal-message'
      status.textContent = message || (this.proposalDisposition === 'rejected' ? '已放弃建议，笔记未改动。' : '已确认并安全写入笔记。')
      card.appendChild(status)
    }
    if (!this.proposalDisposition) {
      const actions = document.createElement('div')
      actions.className = 'dsh-hud-proposal-actions'
      const accept = this.textButton('确认写入', () => this.actOnProposal('accept'))
      accept.classList.add('dsh-hud-proposal-accept')
      actions.append(accept, this.textButton('放弃', () => this.actOnProposal('reject')))
      card.appendChild(actions)
    }
    this.proposalEl.appendChild(card)
  }

  async actOnProposal(action) {
    if (!this.activeRequest || !this.activeProposal || this.requestBusy) return
    this.requestBusy = true
    this.updateComposerState()
    try {
      const result = await this.bridgeRequest('/obsidian-workbench/bridge/external-proposal', 'POST', {
        request_id: this.activeRequest.id,
        proposal_id: this.activeProposal.proposalId,
        action,
      })
      this.proposalDisposition = action === 'accept' ? 'accepted' : 'rejected'
      this.renderProposal(action === 'accept' ? '已确认并安全写入笔记。' : '已放弃建议，笔记未改动。')
      new Notice(action === 'accept' ? 'AI Diff 已写入；Harness 已完成冲突复核。' : '已放弃 AI Diff；笔记未改动。')
      if (result.ok && action === 'accept') void this.captureAndSync(true)
    } catch (error) {
      this.renderProposal(String(error && error.message ? error.message : error))
    } finally {
      this.requestBusy = false
      this.updateComposerState()
    }
  }

  textButton(label, handler, disabled) {
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = label
    button.disabled = !!disabled
    button.addEventListener('click', () => { void handler() })
    return button
  }

  setStatus(text) {
    if (!this.statusEl) return
    this.statusEl.textContent = String(text || '')
    const complete = this.activeRequest?.status === 'complete' && text === '回答完成'
    this.statusEl.classList.toggle('dsh-hud-status-ready', !complete && (!!this.activeProposal || (this.connected && !this.activeRequest)))
    this.statusEl.classList.toggle('dsh-hud-status-complete', complete)
    this.syncThinkingState()
  }

  syncThinkingState() {
    const thinking = this.requestStarting || !!(this.activeRequest && DEEPSEEK_THINKING_STATUSES.has(this.activeRequest.status))
    for (const element of [this.launcherIconEl, this.brandIconEl, this.ribbonEl]) {
      if (!element) continue
      element.classList.toggle('is-thinking', thinking)
      element.dataset.thinking = String(thinking)
    }
    if (this.hudEl) this.hudEl.dataset.thinking = String(thinking)
  }
}

class DshHudSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin)
    this.plugin = plugin
  }

  display() {
    const { containerEl } = this
    containerEl.empty()
    containerEl.createEl('h2', { text: 'DeepSeek Harness AI HUD' })
    containerEl.createEl('p', {
      text: '伴生插件只连接本机 Harness。当前笔记与选区在本机同步；只有明确点击“发送”后才进入 AI 会话。',
      cls: 'setting-item-description',
    })
    new Setting(containerEl)
      .setName('Harness 地址')
      .setDesc('强制只允许本机 HTTP 回环地址；如使用隔离开发端口，可在此修改。')
      .addText((text) => text
        .setPlaceholder('http://127.0.0.1:3080')
        .setValue(this.plugin.settings.serverUrl)
        .onChange(async (value) => {
          try {
            this.plugin.settings.serverUrl = normalizeLocalServerUrl(value)
            text.setValue(this.plugin.settings.serverUrl)
            await this.plugin.saveSettings()
          } catch (error) {
            text.setValue(this.plugin.settings.serverUrl)
            new Notice(String(error && error.message ? error.message : error))
          }
        }))
    new Setting(containerEl)
      .setName('配对令牌路径')
      .setDesc('令牌由 dsh-obsidian-workbench 首次启动时生成，文件权限为 0600。')
      .addText((text) => text
        .setPlaceholder(DEFAULT_SETTINGS.tokenPath)
        .setValue(this.plugin.settings.tokenPath)
        .onChange(async (value) => {
          this.plugin.settings.tokenPath = value.trim() || DEFAULT_SETTINGS.tokenPath
          await this.plugin.saveSettings()
        }))
    new Setting(containerEl)
      .setName('自动同步当前笔记')
      .setDesc('同步文件名、相对路径和选区到本机桥接层；不会因此自动向模型发送。')
      .addToggle((toggle) => toggle
        .setValue(this.plugin.settings.autoSync)
        .onChange(async (value) => {
          this.plugin.settings.autoSync = value
          await this.plugin.saveSettings()
        }))
    new Setting(containerEl)
      .setName('选中文本时显示 AI 菜单')
      .setDesc('在选区附近显示“问 AI / 改写 / 精简 / 解释”；不会仅因选中而向模型发送。')
      .addToggle((toggle) => toggle
        .setValue(this.plugin.settings.showOnSelection)
        .onChange(async (value) => {
          this.plugin.settings.showOnSelection = value
          await this.plugin.saveSettings()
        }))
    new Setting(containerEl)
      .setName('快速捕获目标')
      .setDesc('相对当前 Vault 的 Markdown 路径。目标不存在时新建，存在时追加；都先显示 Diff。')
      .addText((text) => text
        .setPlaceholder(DEFAULT_SETTINGS.capturePath)
        .setValue(this.plugin.settings.capturePath)
        .onChange(async (value) => {
          this.plugin.settings.capturePath = value.trim() || DEFAULT_SETTINGS.capturePath
          await this.plugin.saveSettings()
        }))
    new Setting(containerEl)
      .setName('测试本机连接')
      .setDesc('需要 Harness 网页服务已启动，并且当前打开一篇 Markdown 笔记。')
      .addButton((button) => button.setButtonText('测试').onClick(async () => {
        button.setDisabled(true)
        try {
          await this.plugin.testConnection()
          new Notice('AI HUD 已连接本机 Harness。')
        } catch (error) {
          new Notice(`连接失败：${String(error && error.message ? error.message : error)}`)
        } finally {
          button.setDisabled(false)
        }
      }))
  }
}

module.exports = DshObsidianHudPlugin
