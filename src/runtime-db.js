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
      CREATE TABLE IF NOT EXISTS contexts (scope TEXT NOT NULL, ref_id TEXT NOT NULL, data TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY(scope, ref_id));
      CREATE TABLE IF NOT EXISTS artifacts (id TEXT PRIMARY KEY, turn_id TEXT, thread_id TEXT, job_id TEXT, kind TEXT NOT NULL, path TEXT, name TEXT, media_type TEXT, bytes INTEGER, created_at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS idx_artifacts_thread ON artifacts(thread_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_artifacts_job ON artifacts(job_id, created_at);
      CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS tasks (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, title TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'queued', owner_bot_id TEXT, thread_id TEXT, job_id TEXT, parent_task_id TEXT, data TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS idx_tasks_project ON tasks(project_id,updated_at);
      CREATE TABLE IF NOT EXISTS task_dependencies (task_id TEXT NOT NULL, depends_on TEXT NOT NULL, PRIMARY KEY(task_id, depends_on));
      CREATE TABLE IF NOT EXISTS task_budgets (
        task_id TEXT PRIMARY KEY, root_task_id TEXT NOT NULL, parent_task_id TEXT,
        bot_id TEXT, job_id TEXT, thread_id TEXT, objective TEXT, status TEXT NOT NULL,
        budget TEXT NOT NULL, usage TEXT NOT NULL, progress TEXT NOT NULL, data TEXT NOT NULL,
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_task_budgets_root ON task_budgets(root_task_id, updated_at);
      CREATE TABLE IF NOT EXISTS task_budget_events (
        seq INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT NOT NULL, root_task_id TEXT NOT NULL,
        type TEXT NOT NULL, data TEXT, created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_task_budget_events_root ON task_budget_events(root_task_id, seq);
    `)
    // Migração aditiva: bancos da etapa 2 já têm a tabela mailbox sem as
    // colunas de ciclo de vida. ALTER TABLE preserva os dados existentes.
    this.ensureColumn('mailbox', 'ref_id', 'TEXT')
    this.ensureColumn('mailbox', 'attempts', 'INTEGER NOT NULL DEFAULT 0')
    this.ensureColumn('mailbox', 'next_attempt_at', 'INTEGER')
    this.ensureColumn('mailbox', 'last_error', 'TEXT')
    this.ensureColumn('mailbox', 'updated_at', 'INTEGER')
    this.ensureColumn('mailbox', 'completed_at', 'INTEGER')
    this.ensureColumn('events', 'turn_id', 'TEXT')
    this.ensureColumn('events', 'job_id', 'TEXT')
    this.ensureColumn('events', 'stream', 'INTEGER NOT NULL DEFAULT 1')
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_mailbox_ref ON mailbox(ref_id,status);')
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_events_turn ON events(turn_id,seq);')
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_events_job ON events(job_id,seq);')
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_events_stream ON events(stream,seq);')
  }
  ensureColumn(table, column, definition) {
    const columns = this.db.prepare(`PRAGMA table_info(${table})`).all().map((row) => row.name)
    if (!columns.includes(column)) this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`)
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
  enqueueMailbox({ id = `msg_${randomUUID()}`, botId, kind = 'conversation', refId = null, payload = {} }) {
    const now = Date.now()
    this.db.prepare("INSERT INTO mailbox(id,bot_id,kind,ref_id,payload,status,attempts,created_at,updated_at) VALUES(?,?,?,?,?, 'pending', 0, ?, ?)").run(id, botId, kind, refId, JSON.stringify(payload), now, now)
    return this.db.prepare('SELECT * FROM mailbox WHERE id=?').get(id)
  }
  pendingMailbox(botId, kind = null) {
    const rows = kind
      ? this.db.prepare("SELECT * FROM mailbox WHERE bot_id=? AND kind=? AND status='pending' AND (next_attempt_at IS NULL OR next_attempt_at<=?) ORDER BY seq").all(botId, kind, Date.now())
      : this.db.prepare("SELECT * FROM mailbox WHERE bot_id=? AND status='pending' AND (next_attempt_at IS NULL OR next_attempt_at<=?) ORDER BY seq").all(botId, Date.now())
    return rows.map((r) => ({ ...r, payload: JSON.parse(r.payload) }))
  }
  claimMailbox(botId, limit = 1, kind = null) {
    const now = Date.now()
    return this.transaction(() => {
      const rows = kind
        ? this.db.prepare("SELECT * FROM mailbox WHERE bot_id=? AND kind=? AND status='pending' AND (next_attempt_at IS NULL OR next_attempt_at<=?) ORDER BY seq LIMIT ?").all(botId, kind, now, limit)
        : this.db.prepare("SELECT * FROM mailbox WHERE bot_id=? AND status='pending' AND (next_attempt_at IS NULL OR next_attempt_at<=?) ORDER BY seq LIMIT ?").all(botId, now, limit)
      for (const row of rows) this.db.prepare("UPDATE mailbox SET status='running', updated_at=? WHERE seq=?").run(now, row.seq)
      return rows.map((r) => ({ ...r, payload: JSON.parse(r.payload) }))
    })
  }
  completeMailbox(id, result = null) {
    const now = Date.now()
    this.db.prepare("UPDATE mailbox SET status='completed', completed_at=?, updated_at=? WHERE id=? AND status IN ('pending','running')").run(now, now, id)
    if (result !== null) this.event('mailbox.completed', id, { result })
  }
  failMailbox(id, error = 'falha', delayMs = 1000) {
    const next = Date.now() + Math.max(0, delayMs)
    this.db.prepare("UPDATE mailbox SET status='pending', attempts=attempts+1, next_attempt_at=?, last_error=?, updated_at=? WHERE id=?").run(next, String(error).slice(0, 1000), Date.now(), id)
  }
  cancelMailbox(refId, reason = 'cancelado') {
    this.db.prepare("UPDATE mailbox SET status='cancelled', last_error=?, updated_at=? WHERE ref_id=? AND status IN ('pending','running')").run(String(reason).slice(0, 1000), Date.now(), refId)
  }
  resetRunningMailbox() { this.db.prepare("UPDATE mailbox SET status='pending', next_attempt_at=NULL, updated_at=? WHERE status='running'").run(Date.now()) }
  // No boot, os turnos pendentes são reconstruídos a partir do journal.
  // Limpar as linhas de scheduler evita executar o mesmo turno duas vezes.
  resetTurnMailbox() { this.db.prepare("DELETE FROM mailbox WHERE kind='turn' AND status IN ('pending','running')").run() }
  getMailbox(id) { const row = this.db.prepare('SELECT * FROM mailbox WHERE id=?').get(id); return row ? { ...row, payload: JSON.parse(row.payload) } : null }
  listMailbox({ botId = null, status = null, limit = 200 } = {}) {
    let sql = 'SELECT * FROM mailbox WHERE 1=1'
    const params = []
    if (botId) { sql += ' AND bot_id=?'; params.push(botId) }
    if (status) { sql += ' AND status=?'; params.push(status) }
    sql += ' ORDER BY seq DESC LIMIT ?'; params.push(Math.max(1, Math.min(2000, Number(limit) || 200)))
    return this.db.prepare(sql).all(...params).map((r) => ({ ...r, payload: JSON.parse(r.payload) }))
  }
  setContext(scope, refId, data) {
    const now = Date.now()
    this.db.prepare('INSERT INTO contexts(scope,ref_id,data,created_at,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(scope,ref_id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at').run(scope, refId, JSON.stringify(data ?? {}), now, now)
    return this.getContext(scope, refId)
  }
  getContext(scope, refId) {
    const row = this.db.prepare('SELECT data FROM contexts WHERE scope=? AND ref_id=?').get(scope, refId)
    return row ? JSON.parse(row.data) : null
  }
  listContexts(scope = null, limit = 100) {
    const rows = scope
      ? this.db.prepare('SELECT * FROM contexts WHERE scope=? ORDER BY updated_at DESC LIMIT ?').all(scope, Math.max(1, Math.min(1000, Number(limit) || 100)))
      : this.db.prepare('SELECT * FROM contexts ORDER BY updated_at DESC LIMIT ?').all(Math.max(1, Math.min(1000, Number(limit) || 100)))
    return rows.map((row) => ({ ...row, data: JSON.parse(row.data) }))
  }
  registerArtifact({ id, turnId = null, threadId = null, jobId = null, kind = 'file', path = null, name = null, mediaType = null, bytes = 0 }) {
    this.db.prepare('INSERT OR REPLACE INTO artifacts(id,turn_id,thread_id,job_id,kind,path,name,media_type,bytes,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)').run(id, turnId, threadId, jobId, kind, path, name, mediaType, Number(bytes) || 0, Date.now())
    return this.db.prepare('SELECT * FROM artifacts WHERE id=?').get(id)
  }
  listArtifacts({ threadId = null, turnId = null, jobId = null, limit = 50 } = {}) {
    let sql = 'SELECT * FROM artifacts WHERE 1=1'
    const params = []
    if (threadId) { sql += ' AND thread_id=?'; params.push(threadId) }
    if (turnId) { sql += ' AND turn_id=?'; params.push(turnId) }
    if (jobId) { sql += ' AND job_id=?'; params.push(jobId) }
    sql += ' ORDER BY created_at DESC LIMIT ?'
    params.push(Math.max(1, Math.min(500, Number(limit) || 50)))
    return this.db.prepare(sql).all(...params)
  }
  appendEvent({ type, entityId = null, turnId = null, jobId = null, stream = true, payload = {}, at = null }) {
    const createdAt = Number(at) || Date.now()
    const info = this.db.prepare('INSERT INTO events(type,entity_id,turn_id,job_id,stream,payload,created_at) VALUES(?,?,?,?,?,?,?)')
      .run(type, entityId, turnId, jobId, stream ? 1 : 0, JSON.stringify(payload ?? {}), createdAt)
    const seq = Number(info.lastInsertRowid)
    if (seq % 500 === 0) this.pruneEvents()
    return { seq, type, entityId, turnId, jobId, stream: Boolean(stream), payload, at: createdAt }
  }
  upsertProject({ id, name = null, status = 'active' }) {
    const now = Date.now()
    this.db.prepare('INSERT INTO projects(id,name,status,created_at,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=COALESCE(excluded.name,projects.name), status=excluded.status, updated_at=excluded.updated_at')
      .run(id, name ?? id, status, now, now)
    return this.db.prepare('SELECT * FROM projects WHERE id=?').get(id)
  }
  upsertTask({ id, projectId, title, status = 'queued', ownerBotId = null, threadId = null, jobId = null, parentTaskId = null, data = {} }) {
    const now = Date.now()
    this.db.prepare('INSERT INTO tasks(id,project_id,title,status,owner_bot_id,thread_id,job_id,parent_task_id,data,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET project_id=excluded.project_id, title=excluded.title, status=excluded.status, owner_bot_id=excluded.owner_bot_id, thread_id=excluded.thread_id, job_id=excluded.job_id, parent_task_id=excluded.parent_task_id, data=excluded.data, updated_at=excluded.updated_at')
      .run(id, projectId, String(title ?? id).slice(0, 500), status, ownerBotId, threadId, jobId, parentTaskId, JSON.stringify(data ?? {}), now, now)
    return this.db.prepare('SELECT * FROM tasks WHERE id=?').get(id)
  }
  addTaskDependency(taskId, dependsOn) {
    if (!taskId || !dependsOn || taskId === dependsOn) return false
    this.db.prepare('INSERT OR IGNORE INTO task_dependencies(task_id,depends_on) VALUES(?,?)').run(taskId, dependsOn)
    return true
  }
  getTask(id) {
    const row = this.db.prepare('SELECT * FROM tasks WHERE id=?').get(id)
    return row ? { ...row, data: JSON.parse(row.data ?? '{}') } : null
  }
  updateTask(id, patch = {}) {
    const task = this.getTask(id)
    if (!task) return null
    return this.upsertTask({
      id,
      projectId: patch.projectId ?? task.project_id,
      title: patch.title ?? task.title,
      status: patch.status ?? task.status,
      ownerBotId: patch.ownerBotId ?? task.owner_bot_id,
      threadId: patch.threadId ?? task.thread_id,
      jobId: patch.jobId ?? task.job_id,
      parentTaskId: patch.parentTaskId ?? task.parent_task_id,
      data: { ...(task.data ?? {}), ...(patch.data ?? {}) }
    })
  }
  listProjects({ limit = 100 } = {}) {
    return this.db.prepare('SELECT * FROM projects ORDER BY updated_at DESC LIMIT ?').all(Math.max(1, Math.min(500, Number(limit) || 100)))
  }
  listTasks({ projectId = null, limit = 500 } = {}) {
    const rows = projectId
      ? this.db.prepare('SELECT * FROM tasks WHERE project_id=? ORDER BY updated_at DESC LIMIT ?').all(projectId, Math.max(1, Math.min(2000, Number(limit) || 500)))
      : this.db.prepare('SELECT * FROM tasks ORDER BY updated_at DESC LIMIT ?').all(Math.max(1, Math.min(2000, Number(limit) || 500)))
    return rows.map((row) => ({ ...row, data: JSON.parse(row.data ?? '{}') }))
  }
  taskDependencies(taskId = null) {
    return taskId
      ? this.db.prepare('SELECT * FROM task_dependencies WHERE task_id=?').all(taskId).map((row) => row.depends_on)
      : this.db.prepare('SELECT * FROM task_dependencies').all()
  }
  ledger({ limit = 100 } = {}) {
    const projects = this.listProjects({ limit })
    const tasks = this.listTasks({ limit: limit * 10 })
    const deps = this.taskDependencies()
    const byProject = new Map(projects.map((project) => [project.id, { ...project, tasks: [] }]))
    for (const task of tasks) {
      if (!byProject.has(task.project_id)) byProject.set(task.project_id, { id: task.project_id, name: task.project_id, status: 'active', tasks: [] })
      byProject.get(task.project_id).tasks.push({ ...task, dependsOn: deps.filter((dep) => dep.task_id === task.id).map((dep) => dep.depends_on) })
    }
    return [...byProject.values()].map((project) => ({
      ...project,
      summary: {
        total: project.tasks.length,
        queued: project.tasks.filter((task) => task.status === 'queued').length,
        running: project.tasks.filter((task) => task.status === 'running').length,
        blocked: project.tasks.filter((task) => task.status === 'blocked').length,
        completed: project.tasks.filter((task) => task.status === 'completed').length,
        failed: project.tasks.filter((task) => ['failed', 'cancelled'].includes(task.status)).length
      }
    }))
  }
  upsertTaskBudget({ taskId, rootTaskId, parentTaskId = null, botId = null, jobId = null, threadId = null, objective = '', status = 'queued', budget = {}, usage = {}, progress = {}, data = {} }) {
    const now = Date.now()
    this.db.prepare(`INSERT INTO task_budgets(task_id,root_task_id,parent_task_id,bot_id,job_id,thread_id,objective,status,budget,usage,progress,data,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(task_id) DO UPDATE SET root_task_id=excluded.root_task_id, parent_task_id=excluded.parent_task_id,
        bot_id=excluded.bot_id, job_id=excluded.job_id, thread_id=excluded.thread_id, objective=excluded.objective,
        status=excluded.status, budget=excluded.budget, usage=excluded.usage, progress=excluded.progress,
        data=excluded.data, updated_at=excluded.updated_at`)
      .run(taskId, rootTaskId, parentTaskId, botId, jobId, threadId, String(objective ?? '').slice(0, 8000), status, JSON.stringify(budget ?? {}), JSON.stringify(usage ?? {}), JSON.stringify(progress ?? {}), JSON.stringify(data ?? {}), now, now)
    return this.getTaskBudget(taskId)
  }
  getTaskBudget(taskId) {
    const row = this.db.prepare('SELECT * FROM task_budgets WHERE task_id=?').get(taskId)
    return row ? this._decodeBudgetRow(row) : null
  }
  listTaskBudgets({ rootTaskId = null, status = null, limit = 200 } = {}) {
    let sql = 'SELECT * FROM task_budgets WHERE 1=1'
    const params = []
    if (rootTaskId) { sql += ' AND root_task_id=?'; params.push(rootTaskId) }
    if (status) { sql += ' AND status=?'; params.push(status) }
    sql += ' ORDER BY updated_at DESC LIMIT ?'
    params.push(Math.max(1, Math.min(2000, Number(limit) || 200)))
    return this.db.prepare(sql).all(...params).map((row) => this._decodeBudgetRow(row))
  }
  _decodeBudgetRow(row) {
    return {
      taskId: row.task_id,
      rootTaskId: row.root_task_id,
      parentTaskId: row.parent_task_id,
      botId: row.bot_id,
      jobId: row.job_id,
      threadId: row.thread_id,
      objective: row.objective,
      status: row.status,
      budget: JSON.parse(row.budget ?? '{}'),
      usage: JSON.parse(row.usage ?? '{}'),
      progress: JSON.parse(row.progress ?? '{}'),
      data: JSON.parse(row.data ?? '{}'),
      createdAt: row.created_at,
      updatedAt: row.updated_at
    }
  }
  updateTaskBudgetState(taskId, patch = {}) {
    const current = this.getTaskBudget(taskId)
    if (!current) return null
    return this.upsertTaskBudget({ ...current, ...patch, taskId })
  }
  appendTaskBudgetEvent(taskId, rootTaskId, type, data = {}) {
    const info = this.db.prepare('INSERT INTO task_budget_events(task_id,root_task_id,type,data,created_at) VALUES(?,?,?,?,?)')
      .run(taskId, rootTaskId, type, JSON.stringify(data ?? {}), Date.now())
    return { seq: Number(info.lastInsertRowid), taskId, rootTaskId, type, data, at: Date.now() }
  }
  listTaskBudgetEvents({ rootTaskId = null, taskId = null, limit = 500 } = {}) {
    let sql = 'SELECT * FROM task_budget_events WHERE 1=1'
    const params = []
    if (rootTaskId) { sql += ' AND root_task_id=?'; params.push(rootTaskId) }
    if (taskId) { sql += ' AND task_id=?'; params.push(taskId) }
    sql += ' ORDER BY seq ASC LIMIT ?'
    params.push(Math.max(1, Math.min(5000, Number(limit) || 500)))
    return this.db.prepare(sql).all(...params).map((row) => ({ ...row, data: JSON.parse(row.data ?? '{}') }))
  }
  eventMetrics() {
    const rows = this.db.prepare('SELECT stream, COUNT(*) AS count FROM events GROUP BY stream').all()
    return Object.fromEntries(rows.map((row) => [row.stream ? 'stream' : 'internal', Number(row.count)]))
  }
  counts() {
    const group = (table) => Object.fromEntries(
      this.db.prepare(`SELECT status, COUNT(*) AS count FROM ${table} GROUP BY status`).all()
        .map((row) => [row.status, Number(row.count)])
    )
    const scalar = (table) => Number(this.db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get()?.count) || 0
    return {
      inbox: group('inbox'),
      outbox: group('outbox'),
      mailbox: group('mailbox'),
      tasks: group('tasks'),
      events: this.eventMetrics(),
      projects: scalar('projects'),
      artifacts: scalar('artifacts'),
      taskBudgets: scalar('task_budgets')
    }
  }
  event(type, entityId, payload, { turnId = null, jobId = null } = {}) {
    const at = Date.now()
    return this.appendEvent({
      type, entityId, turnId, jobId, stream: false, at,
      payload: { type, entityId, turnId, jobId, at, data: payload ?? {} }
    })
  }
  listEvents({ after = 0, before = null, turnId = null, jobId = null, type = null, stream = null, limit = 500, order = 'asc' } = {}) {
    let sql = 'SELECT * FROM events WHERE seq>?'
    const params = [Math.max(0, Number(after) || 0)]
    if (before !== null && before !== undefined && Number(before) > 0) { sql += ' AND seq<?'; params.push(Number(before)) }
    if (turnId) { sql += ' AND turn_id=?'; params.push(turnId) }
    if (jobId) { sql += ' AND job_id=?'; params.push(jobId) }
    if (type) { sql += ' AND type=?'; params.push(type) }
    if (stream !== null && stream !== undefined) { sql += ' AND stream=?'; params.push(stream ? 1 : 0) }
    const descending = String(order).toLowerCase() === 'desc'
    sql += ` ORDER BY seq ${descending ? 'DESC' : 'ASC'} LIMIT ?`
    params.push(Math.max(1, Math.min(5000, Number(limit) || 500)))
    return this.db.prepare(sql).all(...params).map((row) => ({
      seq: Number(row.seq),
      type: row.type,
      entityId: row.entity_id,
      turnId: row.turn_id,
      jobId: row.job_id,
      stream: Boolean(row.stream),
      at: Number(row.created_at),
      payload: JSON.parse(row.payload ?? '{}')
    }))
  }
  lastEventSeq() { const row = this.db.prepare('SELECT MAX(seq) AS seq FROM events').get(); return Number(row?.seq) || 0 }
  pruneEvents(max = 50000) {
    const last = this.lastEventSeq()
    if (last > max) this.db.prepare('DELETE FROM events WHERE seq<=?').run(last - max)
  }
  close() { try { this.db.close() } catch {} }
}
