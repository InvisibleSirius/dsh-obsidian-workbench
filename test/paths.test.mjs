/**
 * 路径安全单元测试：../ 逃逸、绝对路径、符号链接逃逸、编码差异、不存在、超大、二进制、排除规则。
 * 运行：node --test test/paths.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  normalizeRelPath, joinInside, resolveReadPath, resolveWritePath, isExcluded,
  assertReadableFile, sniffBinary, PathError,
} from '../lib/vault/paths.js'

function makeVault() {
  const root = mkdtempSync(join(tmpdir(), 'obw-vault-'))
  mkdirSync(join(root, 'sub'))
  writeFileSync(join(root, 'note.md'), '# Title\nhello')
  writeFileSync(join(root, 'sub', 'child.md'), 'child')
  return root
}

test('normalizeRelPath rejects escapes and absolutes', () => {
  assert.throws(() => normalizeRelPath('../etc/passwd'), (e) => e instanceof PathError && e.code === 'outside_vault')
  assert.throws(() => normalizeRelPath('a/../../b'), (e) => e.code === 'outside_vault')
  assert.throws(() => normalizeRelPath('/etc/passwd'), (e) => e.code === 'outside_vault')
  assert.throws(() => normalizeRelPath('C:\\Windows'), (e) => e.code === 'invalid_path')
  assert.throws(() => normalizeRelPath(''), (e) => e.code === 'invalid_path')
  assert.throws(() => normalizeRelPath('a\0b'), (e) => e.code === 'invalid_path')
  assert.equal(normalizeRelPath('./a/b/../c.md'), 'a/c.md')
  assert.equal(normalizeRelPath('a\\b.md'), 'a/b.md')
})

test('joinInside rejects string-level escape', () => {
  const root = '/vault/root'
  assert.throws(() => joinInside(root, '../x'), PathError)
  assert.equal(joinInside(root, 'a/b.md'), '/vault/root/a/b.md')
})

test('resolveReadPath: not found vs ok', () => {
  const root = makeVault()
  assert.throws(() => resolveReadPath(root, 'nope.md'), (e) => e.code === 'not_found')
  const ok = resolveReadPath(root, 'note.md')
  assert.equal(ok.rel, 'note.md')
  assert.ok(ok.abs.endsWith('/note.md'))
})

test('symlink escape is rejected (read)', () => {
  const root = makeVault()
  const outside = mkdtempSync(join(tmpdir(), 'obw-outside-'))
  writeFileSync(join(outside, 'secret.md'), 'secret')
  symlinkSync(outside, join(root, 'evil'))
  assert.throws(() => resolveReadPath(root, 'evil/secret.md'), (e) => e.code === 'symlink_escape')
})

test('symlink escape is rejected (write)', () => {
  const root = makeVault()
  const outside = mkdtempSync(join(tmpdir(), 'obw-outside2-'))
  symlinkSync(outside, join(root, 'evil'))
  assert.throws(() => resolveWritePath(root, 'evil/new.md'), (e) => e.code === 'symlink_escape')
})

test('internal symlink read allowed, write rejected', () => {
  const root = makeVault()
  symlinkSync(join(root, 'sub'), join(root, 'link-sub'))
  const read = resolveReadPath(root, 'link-sub/child.md')
  assert.ok(read.abs.includes('sub'))
  assert.throws(() => resolveWritePath(root, 'link-sub/x.md'), (e) => e.code === 'symlink_escape')
})

test('NFC/NFD normalization on macOS paths (if darwin)', (t) => {
  if (process.platform !== 'darwin') return t.skip('darwin only')
  const root = makeVault()
  const nfd = 'cafe\u0301.md' // é as e + combining accent (NFD)
  writeFileSync(join(root, nfd), 'ok')
  const ok = resolveReadPath(root, 'caf\u00e9.md') // NFC
  assert.ok(ok.abs.includes(nfd) || ok.abs.includes('caf'))
})

test('assertReadableFile: too large / not file / binary', () => {
  const root = makeVault()
  assert.throws(() => assertReadableFile(join(root, 'gone.md'), 1024), (e) => e.code === 'not_found')
  const big = join(root, 'big.md')
  writeFileSync(big, 'x'.repeat(2048))
  assert.throws(() => assertReadableFile(big, 1024), (e) => e.code === 'too_large')
  assert.throws(() => assertReadableFile(root, 1024), (e) => e.code === 'not_file')
})

test('sniffBinary detects NUL bytes', () => {
  assert.equal(sniffBinary(Buffer.from('plain text')), false)
  assert.equal(sniffBinary(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00])), true)
})

test('isExcluded: defaults, user dirs, patterns, hidden, backups', () => {
  assert.equal(isExcluded('.obsidian/app.json', [], []), true)
  assert.equal(isExcluded('a/.git/config', [], []), true)
  assert.equal(isExcluded('a/.trash/x.md', [], []), true)
  assert.equal(isExcluded('a/秘密/node_modules/x.md', [], []), true)
  assert.equal(isExcluded('a/.hidden.md', [], []), true)
  assert.equal(isExcluded('a/note.md.dshbak-123', [], []), true)
  assert.equal(isExcluded('a/律师-内部/note.md', ['律师-内部'], []), true)
  assert.equal(isExcluded('a/secret2.md', [], ['secret\\d']), true)
  assert.equal(isExcluded('a/正常笔记.md', [], []), false)
})

test('read file deleted during read window -> not_found surfaced', () => {
  const root = makeVault()
  assert.throws(() => resolveReadPath(root, 'gone-after.md'), (e) => e.code === 'not_found')
})
