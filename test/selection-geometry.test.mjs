import test from 'node:test'
import assert from 'node:assert/strict'

const { chooseSelectionAnchor: choose, coordinateChanged: changed, nearestSelectionRect: nearest } = await import('../src/client/document/selectionGeometry.ts')

const lineA = { top: 100, left: 20, right: 180, bottom: 120, width: 160, height: 20 }
const lineB = { top: 124, left: 20, right: 220, bottom: 144, width: 200, height: 20 }

test('selection anchor ignores collapsed fragments and follows pointer proximity', () => {
  const collapsed = { top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 }
  assert.equal(nearest([collapsed, lineA, lineB], { clientX: 210, clientY: 130 }), lineB)
  assert.deepEqual(choose([collapsed, lineA], { source: 'pointer', pointer: { clientX: 500, clientY: 110 }, direction: 'forward' }), { top: 100, left: 180, height: 20 })
})

test('keyboard anchor follows focus endpoint and direction fallback', () => {
  const focus = { top: 220, left: 80, right: 92, bottom: 240, width: 12, height: 20 }
  assert.deepEqual(choose([lineA, lineB], { source: 'keyboard', direction: 'forward', focusRect: focus }), { top: 220, left: 92, height: 20 })
  assert.deepEqual(choose([lineA, lineB], { source: 'keyboard', direction: 'backward' }), { top: 100, left: 20, height: 20 })
})

test('coordinate changes below epsilon are deduplicated', () => {
  const a = { top: 10, left: 20, height: 20 }
  assert.equal(changed(a, { top: 11.49, left: 21.49, height: 20.49 }), false)
  assert.equal(changed(a, { top: 11.5, left: 20, height: 20 }), true)
})
