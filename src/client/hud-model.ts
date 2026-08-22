export type HudScopeMode = 'auto' | 'workbench' | 'obsidian' | 'none'
export type HudMode = 'ask' | 'edit' | 'capture'
export type HudOperation = '改写' | '精简' | '扩写' | '学术化' | '解释' | '提取要点' | '补充论证' | '检查逻辑' | '自定义'

export interface HudPoint { x: number; y: number }
export interface HudSize { width: number; height: number }

export interface HudUiState {
  version: 2
  position: HudPoint | null
  size: HudSize
  pinned: boolean
  scopeMode: HudScopeMode
  includeContext: boolean
  mode: HudMode
  operation: HudOperation
  capturePath: string
}

export const HUD_STATE_KEY = 'obw.hudState.v2'
export const HUD_MIN_WIDTH = 340
export const HUD_MIN_HEIGHT = 420
export const HUD_DEFAULT_STATE: HudUiState = {
  version: 2,
  position: null,
  size: { width: 392, height: 610 },
  pinned: false,
  scopeMode: 'auto',
  includeContext: true,
  mode: 'ask',
  operation: '改写',
  capturePath: 'Inbox/AI 快速捕获.md',
}

const OPERATIONS = new Set<HudOperation>(['改写', '精简', '扩写', '学术化', '解释', '提取要点', '补充论证', '检查逻辑', '自定义'])
const SCOPES = new Set<HudScopeMode>(['auto', 'workbench', 'obsidian', 'none'])
const MODES = new Set<HudMode>(['ask', 'edit', 'capture'])

function finite(value: unknown, fallback: number): number {
  const number = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(number) ? number : fallback
}

export function clampHudSize(size: HudSize, viewport = { width: window.innerWidth, height: window.innerHeight }): HudSize {
  return {
    width: Math.round(Math.min(Math.max(finite(size.width, 392), HUD_MIN_WIDTH), Math.max(HUD_MIN_WIDTH, viewport.width - 16))),
    height: Math.round(Math.min(Math.max(finite(size.height, 610), HUD_MIN_HEIGHT), Math.max(HUD_MIN_HEIGHT, viewport.height - 16))),
  }
}

export function clampHudPoint(point: HudPoint, size: HudSize, viewport = { width: window.innerWidth, height: window.innerHeight }): HudPoint {
  return {
    x: Math.round(Math.min(Math.max(finite(point.x, 8), 8), Math.max(8, viewport.width - size.width - 8))),
    y: Math.round(Math.min(Math.max(finite(point.y, 8), 8), Math.max(8, viewport.height - size.height - 8))),
  }
}

export function normalizeHudUiState(input: unknown, viewport?: { width: number; height: number }): HudUiState {
  if (!input || typeof input !== 'object') return { ...HUD_DEFAULT_STATE, size: { ...HUD_DEFAULT_STATE.size } }
  const raw = input as Record<string, unknown>
  const rawSize = raw.size && typeof raw.size === 'object' ? raw.size as Record<string, unknown> : {}
  const size = clampHudSize({ width: finite(rawSize.width, 392), height: finite(rawSize.height, 610) }, viewport)
  const rawPosition = raw.position && typeof raw.position === 'object' ? raw.position as Record<string, unknown> : null
  const position = rawPosition
    ? clampHudPoint({ x: finite(rawPosition.x, 8), y: finite(rawPosition.y, 8) }, size, viewport)
    : null
  const scopeMode = SCOPES.has(raw.scopeMode as HudScopeMode) ? raw.scopeMode as HudScopeMode : 'auto'
  const mode = MODES.has(raw.mode as HudMode) ? raw.mode as HudMode : 'ask'
  const operation = OPERATIONS.has(raw.operation as HudOperation) ? raw.operation as HudOperation : '改写'
  const capturePath = typeof raw.capturePath === 'string' && raw.capturePath.trim()
    ? raw.capturePath.trim().replace(/\\/g, '/').slice(0, 4096)
    : HUD_DEFAULT_STATE.capturePath
  return {
    version: 2,
    position,
    size,
    pinned: raw.pinned === true,
    scopeMode,
    includeContext: raw.includeContext !== false,
    mode,
    operation,
    capturePath,
  }
}

export function loadHudUiState(storage: Pick<Storage, 'getItem'> = localStorage, viewport?: { width: number; height: number }): HudUiState {
  try {
    return normalizeHudUiState(JSON.parse(storage.getItem(HUD_STATE_KEY) ?? 'null'), viewport)
  } catch {
    return normalizeHudUiState(null, viewport)
  }
}

export function saveHudUiState(state: HudUiState, storage: Pick<Storage, 'setItem'> = localStorage): void {
  try { storage.setItem(HUD_STATE_KEY, JSON.stringify(state)) } catch { /* private mode / storage quota */ }
}

export interface HudSlashCommand {
  command: string
  label: string
  mode?: HudMode
  operation?: HudOperation
  prompt?: string
  scope?: HudScopeMode
}

export const HUD_SLASH_COMMANDS: readonly HudSlashCommand[] = [
  { command: '/总结', label: '总结当前内容', mode: 'ask', prompt: '请用简洁的层级要点总结当前内容，并标出仍需核对的事实。' },
  { command: '/解释', label: '解释当前内容', mode: 'ask', prompt: '请用清晰、准确的语言解释当前内容，保留关键概念和限定条件。' },
  { command: '/改写', label: '改写选区（先看 Diff）', mode: 'edit', operation: '改写' },
  { command: '/精简', label: '精简选区（先看 Diff）', mode: 'edit', operation: '精简' },
  { command: '/扩写', label: '扩写选区（先看 Diff）', mode: 'edit', operation: '扩写' },
  { command: '/捕获', label: '快速捕获到 Inbox（先看 Diff）', mode: 'capture' },
  { command: '/无上下文', label: '关闭本次上下文', scope: 'none' },
  { command: '/obsidian', label: '使用 Obsidian 当前笔记', scope: 'obsidian' },
  { command: '/workbench', label: '使用工作台当前笔记', scope: 'workbench' },
] as const

export function matchingSlashCommands(value: string): readonly HudSlashCommand[] {
  const query = value.trim().split(/\s/, 1)[0]
  if (!query.startsWith('/') || value.includes('\n')) return []
  return HUD_SLASH_COMMANDS.filter((item) => item.command.startsWith(query))
}
