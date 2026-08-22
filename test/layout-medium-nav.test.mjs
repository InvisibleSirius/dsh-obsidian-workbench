import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveDockLayout } from '../lib/client/layout/layoutGeometry.js'

const base = {
  shellSidebarWidth: 280,
  leftWidth: 300,
  rightOpen: false,
  rightWidth: 560,
  focused: false,
}

test('中等宽度允许手动打开左导航，并以不占对话轨道的覆盖层显示', () => {
  const layout = resolveDockLayout({ ...base, viewportWidth: 1280, leftOpen: true })
  assert.equal(layout.medium, true)
  assert.equal(layout.leftPanelVisible, true)
  assert.equal(layout.leftPanelOverlay, true)
  assert.equal(layout.leftInset, 0)
})

test('宽屏左导航保持 dock 模式并计入左侧 inset', () => {
  const layout = resolveDockLayout({ ...base, viewportWidth: 1440, leftOpen: true })
  assert.equal(layout.medium, false)
  assert.equal(layout.leftPanelVisible, true)
  assert.equal(layout.leftPanelOverlay, false)
  assert.equal(layout.leftInset, 300)
})
