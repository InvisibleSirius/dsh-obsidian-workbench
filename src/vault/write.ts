/**
 * 受控写入：默认关闭；开启后每次写入必须通过 approval 审批（fail-closed）。
 * 原子写（tmp+rename）、写前冲突检测（内容哈希重读）、可选备份、操作日志。
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync, appendFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { createHash } from 'node:crypto'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { PathError, resolveReadPath, resolveWritePath, assertReadableFile } from './paths.js'
import { buildCitation } from '../shared/citations.js'

export type WriteResult = {
  ok: boolean
  code: 'ok' | 'write_disabled' | 'approval_denied' | 'conflict' | 'not_found' | 'unauthorized' | 'outside_vault' | 'symlink_escape' | 'invalid_path' | 'ambiguous_match' | 'no_match' | 'read_error' | 'too_large' | 'binary_file' | 'not_file'
  message: string
  path?: string
  citation?: string
  preview?: string
  backupPath?: string
  bytes?: number
}

export interface ApprovalLike {
  request(req: {
    agent: Agent
    toolName: string
    callId?: unknown
    reason: string
    signal?: AbortSignal
  }): Promise<string>
}

export interface WriteContext {
  root: string
  vaultName: string
  writeMode: 'off' | 'ask'
  allowWrite: boolean
  backupEnabled: boolean
  maxFileBytes: number
  approval: ApprovalLike
  oplogPath: string
  exec: { agent?: Agent; callId?: unknown; signal?: AbortSignal }
  onChanged: (relPath: string) => void
}

export function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

function fail(code: WriteResult['code'], message: string): WriteResult {
  return { ok: false, code, message }
}

function logOp(ctx: WriteContext, rec: Record<string, unknown>): void {
  try {
    mkdirSync(dirname(ctx.oplogPath), { recursive: true })
    appendFileSync(ctx.oplogPath, JSON.stringify({ ts: Date.now(), ...rec }) + '\n', 'utf8')
  } catch {
    /* 日志失败不影响主流程 */
  }
}

/** 同步门：写开关 / 会话 / 审批服务存在性。任何不满足即拒绝（不读文件）。 */
function gateMode(ctx: WriteContext): WriteResult | null {
  if (ctx.writeMode === 'off' || !ctx.allowWrite) {
    return fail('write_disabled', '写入已关闭：默认只读。请先在 Obsidian 工作台设置中开启写入模式并授权该 Vault。')
  }
  if (!ctx.exec.agent) {
    return fail('write_disabled', '写入需要在活动会话中调用（无 agent 上下文）。')
  }
  if (!ctx.approval) {
    return fail('approval_denied', '审批服务不可用，写入被拒绝（fail-closed）。')
  }
  return null
}

/** 异步审批门：fail-closed。 */
async function gateApproval(ctx: WriteContext, toolName: string, reason: string): Promise<WriteResult | null> {
  const outcome = await ctx.approval.request({
    agent: ctx.exec.agent as Agent,
    toolName,
    callId: ctx.exec.callId,
    reason,
    signal: ctx.exec.signal,
  })
  if (outcome !== 'allowed-once') {
    logOp(ctx, { action: toolName, outcome, denied: true })
    return fail('approval_denied', '用户未批准写入（审批结果：' + outcome + '）。')
  }
  return null
}

/** 原子写：同目录 tmp + rename。 */
function atomicWrite(absPath: string, content: string): void {
  const tmp = absPath + '.tmp-' + process.pid + '-' + Math.random().toString(36).slice(2, 8)
  writeFileSync(tmp, content, 'utf8')
  renameSync(tmp, absPath)
}

function backupBefore(ctx: WriteContext, absPath: string): string | null {
  if (!ctx.backupEnabled) return null
  try {
    const backup = absPath + '.dshbak-' + Date.now()
    copyFileSync(absPath, backup)
    return backup
  } catch {
    return null
  }
}

function readCurrent(root: string, relPath: string, maxBytes: number): { abs: string; text: string; hash: string } {
  const { abs } = resolveReadPath(root, relPath)
  assertReadableFile(abs, maxBytes)
  const text = readFileSync(abs, 'utf8')
  return { abs, text, hash: sha256(text) }
}

/** 新建笔记（目标不得存在）。 */
export async function createNote(ctx: WriteContext, relPath: string, content: string): Promise<WriteResult> {
  try {
    if (typeof content !== 'string' || content.length === 0 || content.length > ctx.maxFileBytes) {
      return fail('invalid_path', '内容为空或超过大小上限（' + ctx.maxFileBytes + ' 字节）。')
    }
    const { abs, rel } = resolveWritePath(ctx.root, relPath)
    if (existsSync(abs)) {
      logOp(ctx, { action: 'create', path: rel, code: 'conflict' })
      return fail('conflict', '目标已存在，拒绝覆盖：' + rel)
    }
    const modeResult = gateMode(ctx)
    if (modeResult) {
      logOp(ctx, { action: 'create', path: rel, code: modeResult.code })
      return modeResult
    }
    const gateResult = await gateApproval(ctx, 'obsidian_create_note', '新建笔记：' + rel + '\n预览（前 800 字符）：\n' + content.slice(0, 800))
    if (gateResult) return gateResult
    mkdirSync(dirname(abs), { recursive: true })
    // mkdir -p 之后再次校验父目录没有变成符号链接
    const { abs: rechecked } = resolveWritePath(ctx.root, rel)
    atomicWrite(rechecked, content)
    ctx.onChanged(rel)
    logOp(ctx, { action: 'create', path: rel, bytes: content.length, hash: sha256(content) })
    return {
      ok: true,
      code: 'ok',
      message: '已创建：' + rel,
      path: rel,
      citation: buildCitation({ vaultName: ctx.vaultName, relPath: rel }),
      bytes: content.length,
    }
  } catch (error) {
    if (error instanceof PathError) return fail(error.code, error.message)
    return fail('read_error', String((error as Error)?.message ?? error))
  }
}

/** 追加（读-验-写，冲突检测）。 */
export async function appendNote(ctx: WriteContext, relPath: string, tail: string): Promise<WriteResult> {
  try {
    if (typeof tail !== 'string' || tail.length === 0 || tail.length > ctx.maxFileBytes) {
      return fail('invalid_path', '追加内容为空或超过大小上限。')
    }
    // 1) 同步门（默认只读时连存在性都不暴露）2) 读快照 3) 审批 4) 冲突检测
    const modeResult = gateMode(ctx)
    if (modeResult) {
      logOp(ctx, { action: 'append', path: relPath, code: modeResult.code })
      return modeResult
    }
    const current = readCurrent(ctx.root, relPath, ctx.maxFileBytes)
    const gateResult = await gateApproval(ctx, 'obsidian_append_note', '追加到：' + relPath + '\n将追加（前 800 字符）：\n' + tail.slice(0, 800))
    if (gateResult) return gateResult
    const fresh = readCurrent(ctx.root, relPath, ctx.maxFileBytes)
    if (fresh.hash !== current.hash) {
      logOp(ctx, { action: 'append', path: relPath, code: 'conflict' })
      return fail('conflict', '文件在审批期间被修改，已取消追加（冲突检测）。请重新调用。')
    }
    const backupPath = backupBefore(ctx, fresh.abs)
    atomicWrite(fresh.abs, fresh.text + '\n' + tail)
    ctx.onChanged(relPath)
    logOp(ctx, { action: 'append', path: relPath, bytes: tail.length, hashBefore: current.hash, hashAfter: sha256(fresh.text + '\n' + tail) })
    return {
      ok: true,
      code: 'ok',
      message: '已追加到：' + relPath,
      path: relPath,
      citation: buildCitation({ vaultName: ctx.vaultName, relPath }),
      backupPath: backupPath ?? undefined,
      bytes: tail.length,
    }
  } catch (error) {
    if (error instanceof PathError) return fail(error.code, error.message)
    return fail('read_error', String((error as Error)?.message ?? error))
  }
}

/** 局部替换：old 必须唯一匹配。 */
export async function updateNote(ctx: WriteContext, relPath: string, oldText: string, newText: string): Promise<WriteResult> {
  try {
    if (typeof oldText !== 'string' || oldText.length === 0) return fail('no_match', 'old 片段不能为空。')
    if (typeof newText !== 'string') return fail('invalid_path', 'new 片段必须是字符串。')
    // 1) 同步门（默认只读时连存在性都不暴露）2) 读快照 3) 审批 4) 冲突检测
    const modeResult = gateMode(ctx)
    if (modeResult) {
      logOp(ctx, { action: 'update', path: relPath, code: modeResult.code })
      return modeResult
    }
    const current = readCurrent(ctx.root, relPath, ctx.maxFileBytes)
    const preview = buildDiffPreview(oldText, newText)
    const gateResult = await gateApproval(ctx, 'obsidian_update_note', '修改：' + relPath + '\n替换预览：\n' + preview.slice(0, 1200))
    if (gateResult) return gateResult
    const first = current.text.indexOf(oldText)
    if (first < 0) return fail('no_match', '未找到要替换的片段。')
    const second = current.text.indexOf(oldText, first + 1)
    if (second >= 0) return fail('ambiguous_match', '要替换的片段出现多次，请提供更长、唯一的上下文。')
    const fresh = readCurrent(ctx.root, relPath, ctx.maxFileBytes)
    if (fresh.hash !== current.hash) {
      logOp(ctx, { action: 'update', path: relPath, code: 'conflict' })
      return fail('conflict', '文件在审批期间被修改，已取消修改（冲突检测）。请重新调用。')
    }
    const freshFirst = fresh.text.indexOf(oldText)
    const freshSecond = fresh.text.indexOf(oldText, freshFirst + 1)
    if (freshFirst < 0 || freshSecond >= 0) return fail('ambiguous_match', '审批后片段匹配失败（消失或不唯一），已取消。')
    const backupPath = backupBefore(ctx, fresh.abs)
    const next = fresh.text.slice(0, freshFirst) + newText + fresh.text.slice(freshFirst + oldText.length)
    atomicWrite(fresh.abs, next)
    ctx.onChanged(relPath)
    logOp(ctx, { action: 'update', path: relPath, hashBefore: fresh.hash, hashAfter: sha256(next), replacedChars: oldText.length, newChars: newText.length, backupPath: backupPath ?? null })
    return {
      ok: true,
      code: 'ok',
      message: '已修改：' + relPath,
      path: relPath,
      citation: buildCitation({ vaultName: ctx.vaultName, relPath }),
      preview: preview.slice(0, 1200),
      backupPath: backupPath ?? undefined,
      bytes: next.length,
    }
  } catch (error) {
    if (error instanceof PathError) return fail(error.code, error.message)
    return fail('read_error', String((error as Error)?.message ?? error))
  }
}

/** 极简 diff 预览：- 删除行 / + 新增行。 */
export function buildDiffPreview(oldText: string, newText: string): string {
  const oldLines = oldText.split('\n')
  const newLines = newText.split('\n')
  const out: string[] = []
  for (const line of oldLines) out.push('- ' + line)
  for (const line of newLines) out.push('+ ' + line)
  return out.join('\n')
}

/** 删除：阶段 4 才提供删除工具；这里保留安全占位（拒绝一切删除）。 */
export function deleteNote(): WriteResult {
  return fail('write_disabled', '本阶段不提供删除功能；如确需删除请在 Obsidian 内操作。')
}
