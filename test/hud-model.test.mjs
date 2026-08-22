import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  clampHudPoint,
  clampHudSize,
  HUD_DEFAULT_STATE,
  HUD_STATE_KEY,
  matchingSlashCommands,
  normalizeHudUiState,
  saveHudUiState,
} from '../lib/client/hud-model.js'

test('HUD v2 state normalizes, clamps and preserves Notion interaction preferences', () => {
  const state = normalizeHudUiState({
    position: { x: 9900, y: -20 },
    size: { width: 9000, height: 10 },
    pinned: true,
    scopeMode: 'obsidian',
    includeContext: false,
    mode: 'edit',
    operation: '精简',
    capturePath: 'Inbox\\灵感.md',
  }, { width: 1200, height: 800 })
  assert.deepEqual(state.size, { width: 1184, height: 420 })
  assert.deepEqual(state.position, { x: 8, y: 8 })
  assert.equal(state.pinned, true)
  assert.equal(state.scopeMode, 'obsidian')
  assert.equal(state.includeContext, false)
  assert.equal(state.mode, 'edit')
  assert.equal(state.operation, '精简')
  assert.equal(state.capturePath, 'Inbox/灵感.md')
})

test('HUD geometry remains within viewport for drag and resize', () => {
  const viewport = { width: 1000, height: 700 }
  assert.deepEqual(clampHudSize({ width: 200, height: 999 }, viewport), { width: 340, height: 684 })
  assert.deepEqual(clampHudPoint({ x: 900, y: 500 }, { width: 340, height: 420 }, viewport), { x: 652, y: 272 })
})

test('slash commands expose ask, guarded edit, capture and scope routes', () => {
  assert.ok(matchingSlashCommands('/').length >= 9)
  assert.deepEqual(matchingSlashCommands('/精').map((item) => item.command), ['/精简'])
  assert.equal(matchingSlashCommands('普通问题').length, 0)
  assert.equal(matchingSlashCommands('/总结\n下一行').length, 0)
})

test('HUD state persistence is versioned under one key', () => {
  const writes = new Map()
  saveHudUiState(HUD_DEFAULT_STATE, { setItem: (key, value) => writes.set(key, value) })
  assert.equal(writes.has(HUD_STATE_KEY), true)
  assert.equal(JSON.parse(writes.get(HUD_STATE_KEY)).version, 2)
})
