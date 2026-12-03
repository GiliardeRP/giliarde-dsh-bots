import fs from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

export class Outbox {
  constructor(root) { this.file = path.join(root, 'outbox-v2.jsonl'); this.items = new Map(); this.loaded = false }
  async load() {
    this.items.clear(); this.loaded = true
    try { for (const line of (await fs.readFile(this.file, 'utf8')).split('\n')) { if (!line.trim()) continue; try { const r = JSON.parse(line); if (r.type === 'event') this.items.set(r.event.id, r.event); else if (r.type === 'delivered') { const e = this.items.get(r.id); if (e) e.status = 'delivered' } } catch {} } } catch {}
    return this
  }
  async ensure() { if (!this.loaded) await this.load(); return this }
  async append(r) { await fs.mkdir(path.dirname(this.file), { recursive: true }); const h = await fs.open(this.file, 'a'); try { await h.write(`${JSON.stringify(r)}\n`); await h.sync() } finally { await h.close() } }
  async enqueue({ type, botId, payload, dedupeKey = null }) {
    await this.ensure()
    if (dedupeKey && [...this.items.values()].some((e) => e.dedupeKey === dedupeKey)) return { duplicated: true }
    const event = { id: `out_${randomUUID()}`, type, botId, payload, dedupeKey, status: 'pending', createdAt: Date.now(), attempts: 0 }
    this.items.set(event.id, event); await this.append({ type: 'event', event }); return { event, duplicated: false }
  }
  pending() { return [...this.items.values()].filter((e) => e.status === 'pending').sort((a,b) => a.createdAt - b.createdAt) }
  async delivered(id) { const e = this.items.get(id); if (!e) return false; e.status = 'delivered'; await this.append({ type: 'delivered', id, at: Date.now() }); return true }
}
