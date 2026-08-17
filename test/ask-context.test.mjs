/**
 * Gate 1（本轮修复）：askNote / askHeading / askSelection 必须把对应范围的上下文
 * 与提问组装成同一条命令（AskWithContextRequest），由 store 单槽原子入队/出队，
 * 不得要求用户先手动点击“加入上下文”；并消除双槽 pending 更新的竞态。
 *
 * 运行前提：npm run build 已生成 lib/client/ask-command.js 与 lib/client/store.js。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildAskNoteCommand,
  buildAskHeadingCommand,
  buildAskSelectionCommand,
  headingRanges,
  headingRangeForLine,
} from '../lib/client/ask-command.js'
import {
  queueAskWithContext,
  takeAskWithContext,
  getSnapshot,
  subscribe,
  setSelectionText,
  openNoteInReader,
  compareWithPrevious,
} from '../lib/client/store.js'

const OUTLINE = [
  { level: 1, text: '总则', anchor: 'a', line: 1 },
  { level: 2, text: '效力', anchor: 'b', line: 4 },
  { level: 1, text: '违约', anchor: 'c', line: 10 },
]

test('buildAskNoteCommand：整篇笔记上下文（仅 path）与提问同一条命令，无需手动加入上下文', () => {
  const cmd = buildAskNoteCommand({ title: '合同法笔记', relPath: '合同法笔记.md' })
  assert.equal(cmd.withSelection, false)
  assert.equal(cmd.contextItems.length, 1)
  assert.equal(cmd.contextItems[0].path, '合同法笔记.md')
  assert.equal(cmd.contextItems[0].heading, undefined)
  assert.match(cmd.question, /合同法笔记/)
  assert.match(cmd.question, /合同法笔记\.md/)
})

test('buildAskHeadingCommand：标题覆盖范围（heading+startLine+endLine）进入上下文并生成提问', () => {
  const range = headingRanges(OUTLINE, 12)[1]
  const cmd = buildAskHeadingCommand({ title: 'T', relPath: 'a.md' }, range)
  assert.equal(cmd.withSelection, false)
  assert.equal(cmd.contextItems.length, 1)
  assert.equal(cmd.contextItems[0].heading, '效力')
  assert.equal(cmd.contextItems[0].startLine, 4)
  assert.equal(cmd.contextItems[0].endLine, 9)
  assert.match(cmd.question, /效力/)
  assert.match(cmd.question, /a\.md/)
})

test('buildAskSelectionCommand：选中文本+起始行进入上下文，withSelection=true', () => {
  const cmd = buildAskSelectionCommand({ title: 'T', relPath: 'a.md' }, '选中的句子', 12)
  assert.equal(cmd.withSelection, true)
  assert.equal(cmd.contextItems[0].selectionText, '选中的句子')
  assert.equal(cmd.contextItems[0].startLine, 12)
})

test('headingRanges：区间到下一个标题前一行/文末；乱序输入按行号排序', () => {
  const ranges = headingRanges(OUTLINE, 12)
  assert.deepEqual(ranges.map((r) => [r.startLine, r.endLine]), [[1, 3], [4, 9], [10, 12]])
  const shuffled = headingRanges([OUTLINE[2], OUTLINE[0], OUTLINE[1]], 12)
  assert.deepEqual(shuffled.map((r) => [r.startLine, r.endLine]), [[1, 3], [4, 9], [10, 12]])
})

test('headingRangeForLine：命中所在标题；无效行回退第一个；无标题返回 undefined', () => {
  assert.equal(headingRangeForLine(OUTLINE, 12, 6).heading.text, '效力')
  assert.equal(headingRangeForLine(OUTLINE, 12, 12).heading.text, '违约')
  assert.equal(headingRangeForLine(OUTLINE, 12, 0).heading.text, '总则')
  assert.equal(headingRangeForLine([], 10, 1), undefined)
})

test('queuedAskWithContext：单槽原子入队/出队，各 emit 一次', () => {
  const cmd = buildAskNoteCommand({ title: 'T', relPath: 'a.md' })
  assert.equal(getSnapshot().pendingAskWithContext, null)
  let emits = 0
  const unsubscribe = subscribe(() => { emits += 1 })
  queueAskWithContext(cmd)
  assert.equal(emits, 1)
  const queued = getSnapshot().pendingAskWithContext
  assert.ok(queued)
  assert.equal(queued.question, cmd.question)
  assert.deepEqual(queued.contextItems, cmd.contextItems)
  const taken = takeAskWithContext()
  assert.equal(emits, 2)
  assert.equal(taken.question, cmd.question)
  assert.equal(getSnapshot().pendingAskWithContext, null)
  unsubscribe()
})

test('queuedAskWithContext：无关更新不撕裂命令（提问与上下文永远同一条）', () => {
  const cmd1 = buildAskNoteCommand({ title: '一', relPath: 'a.md' })
  const cmd2 = buildAskSelectionCommand({ title: '二', relPath: 'b.md' }, '文本', 3)
  queueAskWithContext(cmd1)
  queueAskWithContext(cmd2)
  setSelectionText('x')
  const taken = takeAskWithContext()
  assert.equal(taken.question, cmd2.question)
  assert.equal(taken.withSelection, cmd2.withSelection)
  assert.deepEqual(taken.contextItems, cmd2.contextItems)
  assert.equal(getSnapshot().pendingAskWithContext, null)
})

test('compareWithPrevious：两篇全文上下文与比较提问走统一命令', () => {
  openNoteInReader({ vaultId: 'v1', vaultName: '库', relPath: 'a.md' })
  openNoteInReader({ vaultId: 'v1', vaultName: '库', relPath: 'b.md' })
  const res = compareWithPrevious()
  assert.equal(res.ok, true)
  const cmd = takeAskWithContext()
  assert.ok(cmd)
  assert.equal(cmd.contextItems.length, 2)
  assert.equal(cmd.contextItems[0].path, 'a.md')
  assert.equal(cmd.contextItems[1].path, 'b.md')
  assert.match(cmd.question, /比较/)
})
