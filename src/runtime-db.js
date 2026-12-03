import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'

export class RuntimeDb {
  constructor(root) {
    fs.mkdirSync(root, { recursive: true })
    this.root = root
    this.db = new DatabaseSync(path.join(root, 'runtime-v2.db'))
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;')
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, data TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS inbox (id TEXT PRIMARY KEY, bot_id TEXT NOT NULL, kind TEXT NOT NULL, payload TEXT NOT NULL, dedupe_key TEXT UNIQUE, status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, next_attempt_at INTEGER, created_at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS idx_inbox_pending ON inbox(status, next_attempt_at, created_at);
      CREATE TABLE IF NOT EXISTS outbox (id TEXT PRIMARY KEY, type TEXT NOT NULL, bot_id TEXT NOT NULL, payload TEXT NOT NULL, dedupe_key TEXT UNIQUE, status TEXT NOT NULL, created_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS mailbox (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, bot_id TEXT NOT NULL, kind TEXT NOT NULL, payload TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', created_at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS idx_mailbox_pending ON mailbox(bot_id,status,seq);
      CREATE TABLE IF NOT EXISTS events (seq INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL, entity_id TEXT, payload TEXT, created_at INTEGER NOT NULL);
    `)
  }
  transaction(fn) {
    this.db.exec('BEGIN IMMEDIATE')
    try { const result = fn(); this.db.exec('COMMIT'); return result } catch (error) { try { this.db.exec('ROLLBACK') } catch {}; throw error }
  }
  upsertJob(job) {
    const now = Date.now()
    this.db.prepare('INSERT INTO jobs(id,data,created_at,updated_at) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at').run(job.id, JSON.stringify(job), job.createdAt ?? now, now)
    return job
  }
  getJob(id) { const row = this.db.prepare('SELECT data FROM jobs WHERE id=?').get(id); return row ? JSON.parse(row.data) : null }
  listJobs() { return this.db.prepare('SELECT data FROM jobs ORDER BY created_at DESC').all().map((r) => JSON.parse(r.data)) }
  enqueueInbox({ id = `in_${randomUUID()}`, botId, kind, payload, dedupeKey = null, status = 'pending', attempts = 0, nextAttemptAt = null }) {
    this.db.prepare('INSERT OR IGNORE INTO inbox(id,bot_id,kind,payload,dedupe_key,status,attempts,next_attempt_at,created_at) VALUES(?,?,?,?,?,?,?,?,?)').run(id, botId, kind, JSON.stringify(payload), dedupeKey, status, attempts, nextAttemptAt, Date.now())
    return this.db.prepare('SELECT * FROM inbox WHERE id=?').get(id)
  }
  load() { return this }
  enqueue({ botId, kind = 'event', payload = {}, dedupeKey = null }) {
    const id = `in_${randomUUID()}`
    const info = this.db.prepare('INSERT OR IGNORE INTO inbox(id,bot_id,kind,payload,dedupe_key,status,attempts,next_attempt_at,created_at) VALUES(?,?,?,?,?,?,?,?,?)').run(id, botId, kind, JSON.stringify(payload), dedupeKey, 'pending', 0, null, Date.now())
    if (Number(info.changes) === 0) {
      const existing = this.db.prepare('SELECT * FROM inbox WHERE dedupe_key=?').get(dedupeKey)
      return { entry: existing ? { ...existing, payload: JSON.parse(existing.payload) } : null, duplicated: true }
    }
    const row = this.db.prepare('SELECT * FROM inbox WHERE id=?').get(id)
    return { entry: { ...row, payload: JSON.parse(row.payload) }, duplicated: false }
  }
  pending(botId = null) { return this.pendingInbox(botId) }
  due(botId = null) { return this.pendingInbox(botId) }
  ack(id) { this.ackInbox(id); return true }
  ackKey(key) { const row = this.db.prepare("SELECT id FROM inbox WHERE dedupe_key=? AND status='pending'").get(key); if (!row) return false; this.ackInbox(row.id); return true }
  fail(id, { error = 'falha', delayMs = 1000 } = {}) {
    this.db.prepare("UPDATE inbox SET attempts=attempts+1, next_attempt_at=?, status='pending' WHERE id=?").run(Date.now() + Math.max(0, delayMs), id)
    return true
  }
  pendingInbox(botId = null) {
    const rows = botId
      ? this.db.prepare("SELECT * FROM inbox WHERE status='pending' AND bot_id=? AND (next_attempt_at IS NULL OR next_attempt_at<=?) ORDER BY created_at").all(botId, Date.now())
      : this.db.prepare("SELECT * FROM inbox WHERE status='pending' AND (next_attempt_at IS NULL OR next_attempt_at<=?) ORDER BY created_at").all(Date.now())
    return rows.map((r) => ({ ...r, payload: JSON.parse(r.payload) }))
  }
  ackInbox(id) { this.db.prepare("UPDATE inbox SET status='delivered' WHERE id=?").run(id) }
  enqueueOutbox({ id = `out_${randomUUID()}`, type, botId, payload, dedupeKey = null }) {
    this.db.prepare("INSERT OR IGNORE INTO outbox(id,type,bot_id,payload,dedupe_key,status,created_at) VALUES(?,?,?,?,?, 'pending', ?)").run(id, type, botId, JSON.stringify(payload), dedupeKey, Date.now())
    return this.db.prepare('SELECT * FROM outbox WHERE id=?').get(id)
  }
  outboxEnqueue({ type, botId, payload, dedupeKey = null }) { return this.enqueueOutbox({ type, botId, payload, dedupeKey }) }
  pendingOutbox() { return this.db.prepare("SELECT * FROM outbox WHERE status='pending' ORDER BY created_at").all().map((r) => ({ ...r, payload: JSON.parse(r.payload) })) }
  outboxPending() { return this.pendingOutbox() }
  outboxDelivered(id) { this.markOutboxDelivered(id); return true }
  markOutboxDelivered(id) { this.db.prepare("UPDATE outbox SET status='delivered' WHERE id=?").run(id) }
  enqueueMailbox({ id = `msg_${randomUUID()}`, botId, kind = 'conversation', payload = {} }) {
    this.db.prepare("INSERT INTO mailbox(id,bot_id,kind,payload,status,created_at) VALUES(?,?,?,?, 'pending', ?)").run(id, botId, kind, JSON.stringify(payload), Date.now())
    return this.db.prepare('SELECT * FROM mailbox WHERE id=?').get(id)
  }
  pendingMailbox(botId) { return this.db.prepare("SELECT * FROM mailbox WHERE bot_id=? AND status='pending' ORDER BY seq").all(botId).map((r) => ({ ...r, payload: JSON.parse(r.payload) })) }
  claimMailbox(botId, limit = 1) {
    return this.transaction(() => {
      const rows = this.db.prepare("SELECT * FROM mailbox WHERE bot_id=? AND status='pending' ORDER BY seq LIMIT ?").all(botId, limit)
      for (const row of rows) this.db.prepare("UPDATE mailbox SET status='running' WHERE seq=?").run(row.seq)
      return rows.map((r) => ({ ...r, payload: JSON.parse(r.payload) }))
    })
  }
  event(type, entityId, payload) { this.db.prepare('INSERT INTO events(type,entity_id,payload,created_at) VALUES(?,?,?,?)').run(type, entityId, JSON.stringify(payload ?? {}), Date.now()) }
  close() { try { this.db.close() } catch {} }
}
