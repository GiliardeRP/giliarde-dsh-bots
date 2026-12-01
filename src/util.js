import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'

export const now = () => Date.now()

export function uid(prefix = 'id') {
  return `${prefix}-${crypto.randomUUID()}`
}

export function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason ?? new Error('aborted'))
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, Math.max(0, Number(ms) || 0))
    function onAbort() {
      clearTimeout(timer)
      reject(signal.reason ?? new Error('aborted'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

export function clamp(value, min, max, fallback = min) {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, n))
}

export function asString(value, max = 4000, fallback = '') {
  if (typeof value !== 'string') return fallback
  const trimmed = value.trim()
  return trimmed.length > max ? trimmed.slice(0, max) : trimmed
}

export function asBool(value, fallback = false) {
  return typeof value === 'boolean' ? value : fallback
}

export function asStringArray(value, maxItems = 80, maxLength = 120) {
  if (!Array.isArray(value)) return []
  const out = []
  for (const item of value.slice(0, maxItems)) {
    if (typeof item !== 'string') continue
    const text = item.trim()
    if (!text || text.length > maxLength) continue
    if (!out.includes(text)) out.push(text)
  }
  return out
}

export function truncate(text, max = 12000) {
  const value = String(text ?? '')
  if (value.length <= max) return value
  return `${value.slice(0, Math.max(0, max - 40))}\n… (truncado ${value.length - max} caracteres)`
}

const SECRET_PATTERNS = [
  /(?:api[_-]?key|token|secret|password|passwd|authorization|bearer)\s*[:=]\s*["']?([A-Za-z0-9._~+/=-]{6,})/giu,
  /(?:sk|pk|ghp|gho|xox[baprs])[-_][A-Za-z0-9_-]{10,}/gu,
  /-----BEGIN [A-Z ]+PRIVATE KEY-----[\s\S]*?-----END [A-Z ]+PRIVATE KEY-----/gu,
  /\b[A-Za-z0-9+/]{40,}={0,2}\b/gu
]

export function redact(value) {
  let text = typeof value === 'string' ? value : safeJson(value)
  for (const pattern of SECRET_PATTERNS) {
    text = text.replace(pattern, (match, captured) => {
      const group = typeof captured === 'string' ? captured : ''
      if (group && match.toLowerCase().includes(group.toLowerCase()) && match.length < 80) {
        return match.replace(group, '***')
      }
      return '***'
    })
  }
  for (const [key, secret] of Object.entries(process.env)) {
    if (typeof secret !== 'string' || secret.length < 12) continue
    if (!/(KEY|TOKEN|SECRET|PASSWORD|CREDENTIALS?)/iu.test(key)) continue
    text = text.split(secret).join('***')
  }
  return text
}

export function safeJson(value) {
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

export async function ensureDir(dir) {
  await fs.mkdir(dir, { recursive: true, mode: 0o700 })
}

export async function readJson(file, fallback) {
  try {
    const raw = await fs.readFile(file, 'utf8')
    return JSON.parse(raw)
  } catch (error) {
    if (error?.code === 'ENOENT') return fallback
    throw error
  }
}

export async function atomicWriteJson(file, value) {
  await ensureDir(path.dirname(file))
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`
  const handle = await fs.open(tmp, 'w', 0o600)
  try {
    await handle.writeFile(JSON.stringify(value, null, 2))
    await handle.sync()
  } finally {
    await handle.close()
  }
  await fs.rename(tmp, file)
  // Best effort: make the directory entry durable too. Some filesystems do not
  // permit fsync on directories, so a failure here must not fail the write.
  try {
    const dir = await fs.open(path.dirname(file), 'r')
    try { await dir.sync() } finally { await dir.close() }
  } catch {}
}

export function normalizeForCompare(text) {
  return String(text ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/gu, '')
    .replace(/[^\p{L}\p{N} ]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
}

export function similarity(a, b) {
  const left = new Set(normalizeForCompare(a).split(' ').filter(Boolean))
  const right = new Set(normalizeForCompare(b).split(' ').filter(Boolean))
  if (left.size === 0 || right.size === 0) return 0
  let intersection = 0
  for (const word of left) if (right.has(word)) intersection += 1
  return intersection / Math.max(left.size, right.size)
}

export function initialsOf(name) {
  const parts = String(name || '?').trim().split(/\s+/u).filter(Boolean)
  if (parts.length === 0) return '?'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return `${parts[0][0]}${parts.at(-1)[0]}`.toUpperCase()
}

export function colorFor(seed = '') {
  let hash = 0
  for (let i = 0; i < seed.length; i += 1) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0
  const palette = ['#4f8cff', '#8b5cf6', '#ec4899', '#f59e0b', '#10b981', '#06b6d4', '#ef4444', '#84cc16']
  return palette[hash % palette.length]
}

export function parseCommandLine(command) {
  const text = String(command ?? '').trim()
  if (!text) return []
  const out = []
  let current = ''
  let quote = null
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]
    if (quote) {
      if (ch === quote) quote = null
      else current += ch
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (/\s/u.test(ch)) {
      if (current) out.push(current)
      current = ''
      continue
    }
    current += ch
  }
  if (current) out.push(current)
  return out
}

export function toInt(value, fallback, min = 0, max = Number.MAX_SAFE_INTEGER) {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.round(Math.min(max, Math.max(min, n)))
}
