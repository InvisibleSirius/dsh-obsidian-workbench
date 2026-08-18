/**
 * Vault 目标解析（client 侧）：wikilink/embed 目标 → 真实相对路径候选。
 * 与宿主 Vault 路径安全接口配合：这里只做候选路径生成与探测，
 * 真正的文件访问/越界校验在 Host（note-raw/attachment 走 vault 安全校验）。
 */
export interface TargetTry {
  path: string
}

/**
 * 生成目标候选路径（相对当前笔记目录优先，其次 vault 根）。
 * target 形如 `证据分析` / `法律/民法典` / `附件.png`；
 * 可能无 `.md` 后缀（wikilink 省略）。
 */
export function buildTargetCandidates(currentRelPath: string, target: string): string[] {
  const clean = String(target ?? '').trim()
  if (!clean) return []
  const base = currentRelPath.includes('/') ? currentRelPath.slice(0, currentRelPath.lastIndexOf('/') + 1) : ''
  const exts = ['']
  if (!/\.(md|png|jpe?g|gif|webp|avif|svg|bmp|ico|pdf|txt)$/i.test(clean)) {
    // wikilink 省略扩展名 → 优先 .md
    exts.unshift('.md')
    exts.push('.md') // 最后补一次确保 .md 候选存在
  }
  const seen = new Set<string>()
  const out: string[] = []
  for (const ext of [...new Set(exts)]) {
    for (const candidate of [base + clean + ext, clean + ext]) {
      if (seen.has(candidate)) continue
      seen.add(candidate)
      out.push(candidate)
    }
  }
  return out
}

/** 从 embed target 中分离目标与被定位子路径（#heading / #^block）。 */
export function splitSubpath(target: string): { path: string; subpath?: string } {
  const hash = String(target ?? '').indexOf('#')
  if (hash < 0) return { path: target ?? '' }
  return { path: String(target).slice(0, hash).trim(), subpath: String(target).slice(hash + 1).trim() }
}
