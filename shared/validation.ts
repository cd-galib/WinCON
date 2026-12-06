export const HEX_KEY_RE = /^[0-9a-f]{64}$/i
export const MAX_FILES_PER_TRANSFER = 10000
export const MAX_TEXT_LENGTH = 65536
export const MAX_DISPLAY_NAME_LEN = 128

export function isValidHexKey(value: unknown): value is string {
  return typeof value === 'string' && HEX_KEY_RE.test(value.trim())
}

export function normalizeHexKey(value: string): string {
  return value.trim().toLowerCase()
}

export function isPathSafe(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 4096) return false
  if (value.includes('\0')) return false
  const parts = value.split(/[/\\]+/)
  return !parts.includes('..')
}

export function toRelativePath(raw: string): string {
  const normalized = raw.replace(/\\/g, '/').replace(/^\/+/, '')
  const segments = normalized.split('/').filter((seg) => seg.length > 0 && seg !== '.')
  return segments.join('/')
}

export function isSafeRelativePath(rel: string): boolean {
  if (!rel || rel.length > 1024 || rel.includes('\0')) return false
  if (rel.startsWith('/') || rel.startsWith('\\') || /^[a-zA-Z]:/.test(rel)) return false
  const parts = rel.split('/')
  if (parts.some((p) => p === '..' || p === '.' || p.length === 0 || p.length > 255)) {
    return false
  }
  return true
}

export function sanitizeFileName(name: string, fallback = 'file'): string {
  const base = name.replace(/[/\\]/g, '_').replace(/\0/g, '').trim()
  if (!base || base === '.' || base === '..') return fallback
  return base.slice(0, 255)
}

export interface ParsedRelayCode {
  keyHex: string
  host: string
}

export function parseRelayCode(raw: string): ParsedRelayCode | null {
  const trimmed = raw.trim()
  const body = trimmed.startsWith('relay:') ? trimmed.slice('relay:'.length) : trimmed
  const atIndex = body.indexOf('@')
  if (atIndex === -1) return null
  const keyHex = body.slice(0, atIndex).trim().toLowerCase()
  const host = body.slice(atIndex + 1).trim()
  if (!HEX_KEY_RE.test(keyHex) || host.length === 0 || host.length > 255) return null
  return { keyHex, host }
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let val = bytes / 1024
  let idx = 0
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024
    idx++
  }
  return `${val >= 100 ? val.toFixed(0) : val >= 10 ? val.toFixed(1) : val.toFixed(2)} ${units[idx]}`
}
