import fs from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

export class InboxStore {
  constructor(root) { this.file = path.join(root, 'inbox-v2.jsonl'); this.entries = new Map(); this.loaded = false }
  async load() {
    this.entries.clear(); this.loaded = true
    try {
      for (const line of (await fs.readFile(this.file, 'utf8')).split('\n')) {
        if (!line.trim()) continue
        try { const item = JSON.parse(line); if (item.type === 'entry') this.entries.set(item.entry.id, item.entry); else if (item.type === 'ack') { const entry = this.entries.get(item.id); if (entry) Object.assign(entry, { status: 'delivered', deliveredAt: item.at }) } else if (item.type === 'retry') { const entry = this.entries.get(item.id); if (entry) Object.assign(entry, { status: 'pending', attempts: item.attempts, nextAttemptAt: item.nextAttemptAt, lastError: item.error }) } } catch {}
      }
    } catch {}
    return this
  }
  async append(record) { await fs.mkdir(path.dirname(this.file), { recursive: true }); const h = await fs.open(this.file, 'a'); try { await h.write(`${JSON.stringify(record)}\n`); await h.sync() } finally { await h.close() } }
  async ensure() { if (!this.loaded) await this.load(); return this }
  async enqueue({ botId, kind = 'event', payload = {}, dedupeKey = null }) {
    await this.ensure()
    if (dedupeKey && [...this.entries.values()].some((e) => e.dedupeKey === dedupeKey)) return { duplicated: true }
    const entry = { id: `in_${randomUUID()}`, botId, kind, payload, dedupeKey, status: 'pending', createdAt: Date.now(), attempts: 0 }
    this.entries.set(entry.id, entry); await this.append({ type: 'entry', entry }); return { entry, duplicated: false }
  }
  pending(botId = null) { return [...this.entries.values()].filter((e) => e.status === 'pending' && (!botId || e.botId === botId)).sort((a,b) => a.createdAt - b.createdAt) }
  due(botId = null, at = Date.now()) { return this.pending(botId).filter((e) => !e.nextAttemptAt || e.nextAttemptAt <= at) }
  async fail(id, { error = 'falha de entrega', delayMs = 1000 } = {}) {
    const entry = this.entries.get(id); if (!entry) return false
    entry.attempts = (entry.attempts ?? 0) + 1; entry.nextAttemptAt = Date.now() + Math.max(0, delayMs); entry.lastError = String(error)
    await this.append({ type: 'retry', id, attempts: entry.attempts, nextAttemptAt: entry.nextAttemptAt, error: entry.lastError }); return true
  }
  async ackKey(dedupeKey) {
    const entry = [...this.entries.values()].find((item) => item.dedupeKey === dedupeKey && item.status === 'pending')
    return entry ? this.ack(entry.id) : false
  }
  async ack(id) { const entry = this.entries.get(id); if (!entry) return false; entry.status = 'delivered'; await this.append({ type: 'ack', id, at: Date.now() }); return true }
}
