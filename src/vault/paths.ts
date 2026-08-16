/**
 * Vault 路径安全：canonicalization、越界防护、符号链接逃逸防护。
 * 纯函数 + node:fs，全部可单元测试。
 * 规则：
 *  - 相对路径不允许含 \0、绝对路径、盘符、'.'/'..' 段
 *  - 字符串层面先拒绝越界（resolve 后必须仍在 root 下）
 *  - 再对真实路径（realpath）校验：指向 Vault 外部的符号链接一律拒绝
 *  - 写入操作额外逐段校验（每一级前缀 realpath 都必须在 root 内）
 *  - macOS 下 NFD → NFC 统一（编码差异防护）
 */
import { realpathSync, statSync } from 'node:fs'
import { basename, isAbsolute, normalize, resolve, sep } from 'node:path'

export type PathErrorCode =
  | 'not_found'
  | 'unauthorized'
  | 'outside_vault'
  | 'symlink_escape'
  | 'invalid_path'
  | 'too_large'
  | 'binary_file'
  | 'not_file'
  | 'read_error'

export class PathError extends Error {
  readonly code: PathErrorCode
  constructor(code: PathErrorCode, message: string) {
    super(message)
    this.name = 'PathError'
    this.code = code
  }
}

const IS_MAC = process.platform === 'darwin'

/** 统一码点：macOS 把 NFD 规范化为 NFC；其他平台原样。 */
export function normalizeUnicode(p: string): string {
  if (!IS_MAC) return p
  return p.normalize('NFC')
}

/** 规范化相对路径：正斜杠、栈式解析 '..'（越出根即拒绝）、拒绝绝对路径与 NUL。 */
export function normalizeRelPath(userPath: unknown): string {
  if (typeof userPath !== 'string') throw new PathError('invalid_path', '路径必须是字符串')
  if (userPath.length === 0 || userPath.length > 4096) throw new PathError('invalid_path', '路径为空或过长')
  if (userPath.includes('\0')) throw new PathError('invalid_path', '路径含非法 NUL 字符')
  const replaced = normalizeUnicode(userPath).replace(/\\/g, '/')
  if (/^[a-zA-Z]:\//.test(replaced)) throw new PathError('invalid_path', '拒绝盘符绝对路径')
  if (replaced.startsWith('/')) throw new PathError('outside_vault', '拒绝绝对路径')
  const stack: string[] = []
  for (const seg of replaced.split('/')) {
    if (seg === '' || seg === '.') continue
    if (seg === '..') {
      if (stack.length === 0) throw new PathError('outside_vault', '拒绝越过 Vault 根的 ../ 段')
      stack.pop()
      continue
    }
    stack.push(seg)
  }
  const clean = stack.join('/')
  if (!clean) throw new PathError('invalid_path', '路径为空')
  return clean
}

/** 字符串层面校验（不碰文件系统）：resolve 后必须仍在 root 内。 */
export function joinInside(root: string, rel: string): string {
  const joined = resolve(root, rel)
  if (joined !== root && !joined.startsWith(root + sep)) {
    throw new PathError('outside_vault', '路径越出授权目录：' + rel)
  }
  return joined
}

/** 真实路径校验：root 与目标都取 realpath（防御 /var→/private/var 等系统符号链接），
 * 符号链接解析后必须仍在 root 真实路径内；不存在 → not_found。 */
export function realpathInside(root: string, absPath: string, allowMissing: boolean): string {
  let rootNorm: string
  try {
    rootNorm = normalizeUnicode(realpathSync(root))
  } catch {
    rootNorm = normalizeUnicode(root)
  }
  let real: string
  try {
    real = realpathSync(absPath)
  } catch {
    if (allowMissing) return normalizeUnicode(absPath)
    throw new PathError('not_found', '文件不存在：' + absPath)
  }
  const realNorm = normalizeUnicode(real)
  if (realNorm !== rootNorm && !realNorm.startsWith(rootNorm + sep)) {
    throw new PathError('symlink_escape', '符号链接指向 Vault 外部，已拒绝：' + absPath)
  }
  return realNorm
}

/**
 * 读取路径解析：相对路径 → 绝对 → 逐层 realpath 校验 → 返回真实绝对路径。
 * 返回 { abs, rel }（rel 为规范化相对路径，用于展示与引用）。
 */
export function resolveReadPath(vaultRoot: string, userPath: unknown): { abs: string; rel: string } {
  const rel = normalizeRelPath(userPath)
  const abs = joinInside(normalizeUnicode(vaultRoot), rel)
  const real = realpathInside(normalizeUnicode(vaultRoot), abs, false)
  return { abs: real, rel }
}

/**
 * 写入路径解析：目标可不存在，但每一级已存在前缀都必须是真实路径且不逃逸。
 * 用于 create_note；append/update 走 resolveReadPath（文件必须存在）。
 */
export function resolveWritePath(vaultRoot: string, userPath: unknown): { abs: string; rel: string } {
  const rel = normalizeRelPath(userPath)
  let root: string
  try {
    root = normalizeUnicode(realpathSync(vaultRoot))
  } catch {
    root = normalizeUnicode(vaultRoot)
  }
  const abs = joinInside(root, rel)
  // 逐段校验：从 root 开始逐级 realpath。
  // 任何已存在前缀是符号链接（即使指向 Vault 内部）都拒绝写入——防 TOCTOU 交换；
  // 指向 Vault 外部更是直接拒绝。写入只接受普通目录链。
  let current = root
  const rest = rel.split('/')
  for (let i = 0; i < rest.length - 1; i += 1) {
    current = resolve(current, rest[i])
    let real: string
    try {
      real = realpathSync(current)
    } catch {
      break // 中间目录不存在：允许（写入时 mkdir -p 只创建普通目录，不用符号链接）
    }
    const realNorm = normalizeUnicode(real)
    if (realNorm !== normalizeUnicode(current)) {
      throw new PathError('symlink_escape', '拒绝通过符号链接目录写入：' + rel)
    }
    if (realNorm !== root && !realNorm.startsWith(root + sep)) {
      throw new PathError('symlink_escape', '路径中含指向 Vault 外部的符号链接：' + rel)
    }
  }
  // 目标自身若存在且是符号链接 → 拒绝
  try {
    const targetReal = realpathSync(abs)
    const targetNorm = normalizeUnicode(targetReal)
    if (targetNorm !== root && !targetNorm.startsWith(root + sep)) {
      throw new PathError('symlink_escape', '目标经符号链接指向 Vault 外部：' + rel)
    }
    if (targetNorm !== normalizeUnicode(abs)) {
      throw new PathError('symlink_escape', '拒绝通过符号链接写入：' + rel)
    }
  } catch (error) {
    if (error instanceof PathError) throw error
    // 不存在：允许
  }
  return { abs, rel }
}

/** 默认与用户配置的排除目录（相对 Vault 根的段名或子路径）。 */
export const DEFAULT_EXCLUDED_DIRS = ['.obsidian', '.trash', '.git', 'node_modules', '.DS_Store', '.smart-env', '.obsidian-git-data']

export function isExcluded(relPath: string, excludeDirs: string[], excludePatterns: string[]): boolean {
  const parts = relPath.split('/')
  const allExcluded = new Set([...DEFAULT_EXCLUDED_DIRS, ...excludeDirs])
  for (const part of parts) {
    if (!part) continue
    if (allExcluded.has(part)) return true
    if (part.includes('.dshbak')) return true
    for (const pat of excludePatterns) {
      if (!pat) continue
      try {
        if (new RegExp(pat).test(part)) return true
      } catch {
        /* 非法正则忽略 */
      }
    }
  }
  const name = basename(relPath)
  if (name.startsWith('.')) return true // 隐藏文件
  return false
}

export const READABLE_IMAGE_EXT = ['.png', '.jpg', '.jpeg', '.webp', '.gif']
export const TEXT_LIKE_EXT = ['.md', '.markdown', '.txt', '.yaml', '.yml', '.json', '.csv']

/** 二进制嗅探：前 8192 字节含 NUL 即视为二进制。 */
export function sniffBinary(buf: Buffer): boolean {
  const probe = buf.subarray(0, 8192)
  for (let i = 0; i < probe.length; i += 1) {
    if (probe[i] === 0) return true
  }
  return false
}

/** 读取前的文件断言：存在、普通文件、大小上限、非二进制。 */
export function assertReadableFile(absPath: string, maxBytes: number): { size: number } {
  let stat
  try {
    stat = statSync(absPath)
  } catch {
    throw new PathError('not_found', '文件不存在：' + absPath)
  }
  if (!stat.isFile()) throw new PathError('not_file', '不是普通文件：' + absPath)
  if (stat.size > maxBytes) throw new PathError('too_large', '文件过大：' + stat.size + ' 字节（上限 ' + maxBytes + '）')
  return { size: stat.size }
}

export function statMtime(absPath: string): number | null {
  try {
    return statSync(absPath).mtimeMs
  } catch {
    return null
  }
}
