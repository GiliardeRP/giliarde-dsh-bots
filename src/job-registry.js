import fs from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'

const STATES = new Set(['queued','delivered','running','waiting','partial','needs_input','retry_wait','cancel_requested','failed','timed_out','interrupted','completed','cancelled','rejected'])
const TERMINAL = new Set(['completed','failed','timed_out','cancelled','rejected'])
const TRANSITIONS = {
  queued: ['delivered','running','cancelled','rejected'],
  delivered: ['running','cancelled','rejected'],
  running: ['completed','waiting','partial','needs_input','retry_wait','cancel_requested','failed','timed_out','interrupted'],
  waiting: ['running','partial','completed','failed','cancelled'],
  partial: ['running','completed','failed','cancelled'],
  needs_input: ['running','cancelled','failed','timed_out'],
  retry_wait: ['running','cancelled','failed'],
  cancel_requested: ['cancelled','failed'],
  interrupted: ['running','failed','cancelled'],
  completed: [], failed: [], timed_out: [], cancelled: [], rejected: []
}
const INITIAL = { status: 'queued', tentativa: 1, delivery: 'pending', createdAt: Date.now(), updatedAt: Date.now(), lastSignalAt: null, deadlineAt: null, startedAt: null, endedAt: null }

export class JobRegistry {
  constructor(root) { this.file = `${root}/jobs-v2.jsonl`; this.jobs = new Map(); this.byKey = new Map(); this.loaded = false }
  async load() {
    this.jobs.clear(); this.byKey.clear()
    let raw = ''
    try { raw = await fs.readFile(this.file, 'utf8') } catch {}
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue
      try { const item = JSON.parse(line); if (item.type === 'job') { this.jobs.set(item.job.id, item.job); if (item.job.idempotencyKey) this.byKey.set(item.job.idempotencyKey, item.job.id) } else if (item.type === 'patch') { const job = this.jobs.get(item.jobId); if (job) Object.assign(job, item.patch) } } catch {}
    }
    this.loaded = true; return this
  }
  async append(record) {
    await fs.mkdir(this.file.replace(/\/[^/]+$/, ''), { recursive: true })
    const handle = await fs.open(this.file, 'a')
    try { await handle.write(`${JSON.stringify(record)}\n`); await handle.sync() } finally { await handle.close() }
  }
  async create(input = {}) {
    if (!this.loaded) await this.load()
    if (input.idempotencyKey && this.byKey.has(input.idempotencyKey)) {
      const existing = this.jobs.get(this.byKey.get(input.idempotencyKey))
      if (existing) return { job: existing, duplicated: true }
    }
    const now = Date.now()
    const job = { ...INITIAL, ...input, id: input.id ?? `job_${randomUUID()}`, createdAt: now, updatedAt: now, status: 'queued', idempotencyKey: input.idempotencyKey ?? null }
    this.jobs.set(job.id, job); if (job.idempotencyKey) this.byKey.set(job.idempotencyKey, job.id)
    await this.append({ type: 'job', job }); return { job, duplicated: false }
  }
  async importLegacy(jobs = []) {
    if (!this.loaded) await this.load()
    let imported = 0
    for (const legacy of jobs) {
      if (!legacy?.id || this.jobs.has(legacy.id)) continue
      const job = { ...INITIAL, ...legacy, id: legacy.id, createdAt: legacy.createdAt ?? Date.now(), updatedAt: legacy.updatedAt ?? Date.now() }
      this.jobs.set(job.id, job)
      if (job.idempotencyKey) this.byKey.set(job.idempotencyKey, job.id)
      await this.append({ type: 'job', job })
      imported += 1
    }
    return imported
  }

  get(id) { return this.jobs.get(id) ?? null }
  list(filter = {}) { return [...this.jobs.values()].filter((job) => (!filter.status || job.status === filter.status) && (!filter.projectId || job.projectId === filter.projectId)).sort((a,b) => b.createdAt - a.createdAt) }
  async transition(id, next, patch = {}) {
    const job = this.jobs.get(id); if (!job) throw new Error(`job não encontrado: ${id}`)
    if (!STATES.has(next)) throw new Error(`estado inválido: ${next}`)
    if (TERMINAL.has(job.status)) throw new Error(`transição proibida: ${job.status} → ${next}`)
    if (!TRANSITIONS[job.status]?.includes(next)) throw new Error(`transição proibida: ${job.status} → ${next}`)
    const now = Date.now()
    Object.assign(job, patch, { status: next, updatedAt: now, ...(next === 'running' ? { startedAt: job.startedAt ?? now } : {}), ...(TERMINAL.has(next) ? { endedAt: now } : {}) })
    if (patch.lastSignalAt === undefined) job.lastSignalAt = now
    await this.append({ type: 'patch', jobId: id, patch: { ...patch, status: next, updatedAt: now, startedAt: job.startedAt, endedAt: job.endedAt, lastSignalAt: job.lastSignalAt } })
    return job
  }
  static resolveAgent(value, agents, slug = (name) => String(name ?? '').normalize('NFD').replace(/[\u0300-\u036f]/gu,'').toLowerCase().replace(/[^a-z0-9]+/gu,'-').replace(/^-|-$/gu,'')) {
    const raw = String(value ?? '').trim(); if (!raw) return { error: 'destino vazio', validos: agents.map(a => ({ id: a.id, nome: a.name, slug: slug(a.name) })) }
    const byId = agents.find(a => a.id === raw); if (byId) return { agent: byId }
    const bySlug = agents.find(a => slug(a.name) === slug(raw)); if (bySlug) return { agent: bySlug }
    const norm = (v) => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/gu,'').toLowerCase().replace(/[^a-z0-9]+/gu,' ').trim()
    const exact = agents.filter(a => norm(a.name) === norm(raw)); if (exact.length === 1) return { agent: exact[0] }; if (exact.length > 1) return { error: 'destino ambíguo', candidatos: exact, validos: agents.map(a => ({ id: a.id, nome: a.name, slug: slug(a.name) })) }
    const tokens = norm(raw).split(/\s+/u).filter(Boolean); const matches = agents.filter(a => tokens.every(t => norm(a.name).includes(t))); if (matches.length === 1) return { agent: matches[0] }
    return { error: 'destino não encontrado', candidatos: matches, validos: agents.map(a => ({ id: a.id, nome: a.name, slug: slug(a.name) })) }
  }
}
