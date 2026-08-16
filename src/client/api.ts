/**
 * Client API：同源 fetch 封装（/obsidian-workbench/*）。
 */
export interface VaultSummary {
  id: string
  name: string
  path: string
  confirmed: boolean
  allowWrite: boolean
  active: boolean
  stats: any
}

export interface WorkbenchState {
  activeVaultId: string
  writeMode: string
  maxContextChars: number
  vaults: VaultSummary[]
}

async function asJson(res: Response): Promise<unknown> {
  const text = await res.text()
  try {
    return JSON.parse(text)
  } catch {
    throw new Error('HTTP ' + res.status + '：非 JSON 响应')
  }
}

export async function apiGet(path: string): Promise<any> {
  const res = await fetch(path, { cache: 'no-store' })
  return asJson(res)
}

export async function apiPost(path: string, body: unknown): Promise<any> {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    cache: 'no-store',
    body: JSON.stringify(body ?? {}),
  })
  return asJson(res)
}

export function enc(params: Record<string, string>): string {
  const usp = new URLSearchParams()
  for (const key of Object.keys(params)) {
    if (params[key] !== undefined && params[key] !== null && params[key] !== '') usp.set(key, params[key])
  }
  const q = usp.toString()
  return q ? '?' + q : ''
}

export function noteUrl(vaultId: string, path: string, extra?: Record<string, string>): string {
  return '/obsidian-workbench/note' + enc({ vault: vaultId, path, ...(extra ?? {}) })
}

export function attachmentUrl(vaultId: string, path: string): string {
  return '/obsidian-workbench/attachment' + enc({ vault: vaultId, path })
}

export async function fetchAttachment(vaultId: string, path: string): Promise<string | null> {
  try {
    const res = await fetch(attachmentUrl(vaultId, path), { cache: 'no-store' })
    if (!res.ok) return null
    const blob = await res.blob()
    return URL.createObjectURL(blob)
  } catch {
    return null
  }
}
