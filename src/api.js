import fs from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { constants as fsConstants } from 'node:fs'
import path from 'node:path'
import { asString, asStringArray, now, redact, safeJson, toInt } from './util.js'
import { chatKeyForBot, chatKeyForGroup, defaultBot, defaultGroup, defaultMessage, defaultRoutine } from './store.js'
import { nextRunAt as nextRoutineRun } from './routines.js'
import { McpService } from './mcp.js'
import { classifyInput } from './dispatcher.js'

const MAX_BODY_BYTES = 16 * 1024 * 1024

const TOOL_NAMES = [
  'bash', 'read', 'read_many', 'write', 'edit', 'glob', 'grep', 'web_search', 'web_fetch', 'list_bots', 'send_bot_message', 'send_file', 'run_script', 'write_many', 'status_update', 'chat_reply', 'get_bot_job', 'wait_bot_job', 'create_bot',
  'computer_screenshot', 'computer_mouse', 'computer_type', 'computer_key', 'computer_scroll',
  'computer_open_app', 'computer_windows', 'computer_wait', 'computer_release'
]

function sendJson(res, status, value) {
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff'
  })
  res.end(body)
}

function sendText(res, status, text) {
  res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' })
  res.end(text)
}

function sudoNoPassword() {
  return new Promise((resolve) => {
    const child = spawn('sudo', ['-n', 'true'], { stdio: ['ignore', 'ignore', 'pipe'] })
    let stderr = ''
    const timer = setTimeout(() => { try { child.kill('SIGKILL') } catch {} ; resolve({ ok: false, error: 'sudo timeout' }) }, 10000)
    child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8').slice(0, 500) })
    child.on('error', (error) => { clearTimeout(timer); resolve({ ok: false, error: error.message }) })
    child.on('close', (code) => { clearTimeout(timer); resolve({ ok: code === 0, error: stderr.trim() }) })
  })
}

function sudoWithPassword(password) {
  return new Promise((resolve) => {
    const child = spawn('sudo', ['-S', '-p', '', '-v'], { stdio: ['pipe', 'ignore', 'pipe'] })
    let stderr = ''
    const timer = setTimeout(() => { try { child.kill('SIGKILL') } catch {} ; resolve({ ok: false, error: 'sudo timeout' }) }, 15000)
    child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8').slice(0, 500) })
    child.on('error', (error) => { clearTimeout(timer); resolve({ ok: false, error: error.message }) })
    child.on('close', (code) => { clearTimeout(timer); resolve({ ok: code === 0, error: stderr.trim() }) })
    child.stdin.end(`${password}\n`)
  })
}

async function readBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_BODY_BYTES) throw new Error('corpo da requisição grande demais')
    chunks.push(chunk)
  }
  if (chunks.length === 0) return {}
  const raw = Buffer.concat(chunks).toString('utf8')
  if (!raw.trim()) return {}
  try {
    return JSON.parse(raw)
  } catch {
    throw new Error('JSON inválido')
  }
}

function sameOrigin(req) {
  const origin = req.headers.origin
  if (!origin) return true
  try {
    return new URL(origin).host === req.headers.host
  } catch {
    return false
  }
}

function admitted(ctx, req, res) {
  if (!sameOrigin(req)) {
    sendText(res, 403, 'forbidden origin')
    return false
  }
  try {
    const admission = ctx.connection.admit(req)
    if (admission && 'rejection' in admission) {
      sendText(res, admission.rejection, admission.rejection === 401 ? 'unauthorized' : 'forbidden')
      return false
    }
    return true
  } catch {
    sendText(res, 401, 'unauthorized')
    return false
  }
}

function normalizeAvatar(value, fallbackName, fallbackId) {
  if (value && typeof value === 'object') {
    if (value.kind === 'data' && typeof value.dataUrl === 'string' && value.dataUrl.startsWith('data:image/') && value.dataUrl.length < 400000) {
      return { kind: 'data', dataUrl: value.dataUrl }
    }
    if (value.kind === 'initials') {
      return {
        kind: 'initials',
        color: typeof value.color === 'string' && /^#[0-9a-f]{6}$/iu.test(value.color) ? value.color : '#4f8cff',
        initials: asString(value.initials, 3, fallbackName.slice(0, 2).toUpperCase())
      }
    }
  }
  return { kind: 'initials', color: '#4f8cff', initials: String(fallbackName || '?').slice(0, 2).toUpperCase() }
}

function sanitizeModel(value) {
  const provider = asString(value?.provider, 120, 'deepseek-official')
  const model = asString(value?.model, 160, 'deepseek-flash')
  const reasoningEffort = asString(value?.reasoningEffort, 40, '')
  return { provider, model, ...(reasoningEffort ? { reasoningEffort } : {}) }
}

function sanitizeBotInput(input) {
  return {
    name: asString(input?.name, 120, 'Novo bot'),
    description: asString(input?.description, 600, ''),
    personality: asString(input?.personality, 6000, ''),
    model: sanitizeModel(input?.model),
    disabledTools: asStringArray(input?.disabledTools, 80, 80),
    computerUse: input?.computerUse !== false,
    canManage: input?.canManage === true,
    accessMode: input?.accessMode === 'full' ? 'full' : 'confirm',
    turnTimeoutMs: toInt(input?.turnTimeoutMs, 600000, 10000, 1800000),
    autonomy: input?.autonomy === 'proactive' ? 'proactive' : 'on_call',
    autoLearn: input?.autoLearn === true,
    limits: {
      // 0 = ilimitado; valores positivos continuam limitados.
      maxSteps: toInt(input?.limits?.maxSteps, 24, 0, 200),
      maxTokensHour: toInt(input?.limits?.maxTokensHour, 250000, 0, 100000000),
      maxTokensDay: toInt(input?.limits?.maxTokensDay, 1000000, 0, 1000000000)
    }
  }
}

function publicBot(bot, runner) {
  if (!bot) return null
  const status = runner.statusFor(bot)
  return {
    ...bot,
    status,
    cost: runner.costFor(bot.id),
    effectiveLimits: {
      maxSteps: Number(bot.limits?.maxSteps) === 0 ? 0 : Math.max(1, Math.min(200, Number(bot.limits?.maxSteps) || 24)),
      maxTokensHour: Number(bot.limits?.maxTokensHour) === 0 ? 0 : Math.max(1, Math.min(100000000, Number(bot.limits?.maxTokensHour) || 250000)),
      maxTokensDay: Number(bot.limits?.maxTokensDay) === 0 ? 0 : Math.max(1, Math.min(1000000000, Number(bot.limits?.maxTokensDay) || 1000000)),
      turnTimeoutMs: Math.max(10000, Math.min(1800000, Number(bot.turnTimeoutMs) || 600000))
    },
    memoryCount: 0
  }
}

function publicGroup(group) {
  return group ? { ...group } : null
}

function sseHead(res) {
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
    'x-content-type-options': 'nosniff'
  })
  res.write('retry: 1500\n\n')
}

function sseSend(res, data, id = null) {
  try {
    const prefix = id !== null && id !== undefined ? `id: ${id}\n` : ''
    res.write(`${prefix}data: ${JSON.stringify(data)}\n\n`)
  } catch {}
}

export class BotsApi {
  constructor({ ctx, store, runner, groups, desktop, confirmations, durable, config, version = null, logger }) {
    this.ctx = ctx
    this.store = store
    this.runner = runner
    this.groups = groups
    this.desktop = desktop
    this.confirmations = confirmations
    this.durable = durable
    this.config = config
    this.version = version
    this.mcp = new McpService({ store, runner, durable, logger, config })
    this.logger = logger
    this.clients = new Set()
    this.desktopClients = new Set()
    this.desktopTimer = null
    this.broadcast = (event) => this.broadcastEvent(event)
  }

  register() {
    const disposers = []
    disposers.push(this.ctx.webServer.register({
      kind: 'prefix',
      path: '/bots-api',
      handler: (req, res) => this.handle(req, res)
    }))
    return () => {
      for (const dispose of disposers) {
        try { dispose() } catch {}
      }
      for (const res of this.clients) {
        try { res.end() } catch {}
      }
      for (const res of this.desktopClients) {
        try { res.end() } catch {}
      }
      this.clients.clear()
      this.desktopClients.clear()
      if (this.desktopTimer) {
        clearInterval(this.desktopTimer)
        this.desktopTimer = null
      }
    }
  }

  broadcastEvent(event) {
    let seq = null
    try {
      const turnId = event.turnId ?? event.turn?.id ?? event.execution?.executionId ?? null
      const jobId = event.jobId ?? event.job?.id ?? null
      const stored = this.runner.runtimeDb.appendEvent({
        type: event.type ?? 'event',
        entityId: event.id ?? turnId ?? jobId ?? null,
        turnId,
        jobId,
        stream: true,
        at: Number(event.at) || now(),
        payload: event
      })
      seq = stored.seq
    } catch {}
    const frame = seq === null ? event : { ...event, seq }
    for (const res of this.clients) sseSend(res, frame, seq)
  }

  async handle(req, res) {
    const mcpPath = new URL(req.url, 'http://localhost').pathname
    if (mcpPath === '/bots-api/mcp') return this.mcp.handle(req, res)
    if (!admitted(this.ctx, req, res)) return
    const url = new URL(req.url, 'http://localhost')
    const pathname = url.pathname
    try {
      if (pathname === '/bots-api/events') return this.handleEvents(req, res)
      if (pathname === '/bots-api/desktop/stream') return this.handleDesktopStream(req, res)
      if (req.method === 'GET' && pathname === '/bots-api/bootstrap') return sendJson(res, 200, await this.bootstrap())
      if (req.method === 'GET' && pathname === '/bots-api/desktop') return sendJson(res, 200, { desktop: this.desktop.state(), kill: this.runner.killSwitch })
      if (req.method === 'GET' && pathname === '/bots-api/mcp/config') return sendJson(res, 200, { ok: true, mcp: this.mcp.publicConfig() })
      if (req.method === 'GET' && pathname === '/bots-api/executions') {
        const executions = Object.fromEntries(this.store.listBots().map((bot) => [bot.id, this.runner.getExecution(bot.id)]).filter(([, execution]) => execution))
        return sendJson(res, 200, { ok: true, executions })
      }
      if (req.method === 'GET' && pathname === '/bots-api/runtime/events') {
        const limit = Math.min(5000, Math.max(1, Number(url.searchParams.get('limit')) || 500))
        const after = Math.max(0, Number(url.searchParams.get('after')) || 0)
        const beforeParam = Number(url.searchParams.get('before'))
        const filters = {
          after,
          before: Number.isFinite(beforeParam) && beforeParam > 0 ? beforeParam : null,
          turnId: url.searchParams.get('turnId'),
          jobId: url.searchParams.get('jobId'),
          type: url.searchParams.get('type'),
          order: url.searchParams.get('order') === 'desc' ? 'desc' : 'asc',
          limit: limit + 1
        }
        const rows = this.runner.runtimeDb.listEvents(filters)
        const hasMore = rows.length > limit
        const page = rows.slice(0, limit).map((row) => ({
          ...row.payload,
          seq: row.seq,
          at: row.payload?.at ?? row.at,
          turnId: row.turnId ?? row.payload?.turnId ?? null,
          jobId: row.jobId ?? row.payload?.jobId ?? null
        }))
        const fallback = page.length === 0 && after === 0
          ? (this.durable?.listEvents({
              turnId: filters.turnId,
              jobId: filters.jobId,
              limit
            }) ?? [])
          : []
        return sendJson(res, 200, {
          ok: true,
          events: page.length > 0 ? page : fallback,
          pagination: {
            after,
            before: filters.before,
            limit,
            hasMore,
            nextAfter: page.at(-1)?.seq ?? after,
            nextBefore: page[0]?.seq ?? filters.before
          }
        })
      }
      if (req.method === 'GET' && pathname === '/bots-api/runtime/version') {
        return sendJson(res, 200, { ok: true, version: this.version, node: process.version })
      }
      if (req.method === 'GET' && pathname === '/bots-api/runtime/tasks') {
        const rootTaskId = url.searchParams.get('rootTaskId')
        return sendJson(res, 200, {
          ok: true,
          tasks: this.runner.taskBudget.tree(rootTaskId, { limit: Math.min(1000, Number(url.searchParams.get('limit')) || 200) }),
          summary: this.runner.taskBudget.summary(rootTaskId)
        })
      }
      if (req.method === 'GET' && pathname === '/bots-api/projects') {
        const projects = this.runner.runtimeDb.ledger({ limit: 50 })
        return sendJson(res, 200, { ok: true, projects, summary: projects.reduce((acc, project) => ({ total: acc.total + project.summary.total, running: acc.running + project.summary.running, completed: acc.completed + project.summary.completed, failed: acc.failed + project.summary.failed }), { total: 0, running: 0, completed: 0, failed: 0 }) })
      }
      if (req.method === 'GET' && pathname === '/bots-api/metrics') {
        return this.handleMetrics(res, url)
      }
      if (req.method === 'GET' && pathname === '/bots-api/reports/audit') {
        return sendJson(res, 200, { ok: true, report: this.auditReport() })
      }
      if (req.method === 'GET' && pathname === '/bots-api/approval-grants') {
        return sendJson(res, 200, { ok: true, grants: this.durable?.listApprovalGrants({ limit: 200 }) ?? [] })
      }
      if (req.method === 'GET' && pathname === '/bots-api/runtime') {
        const full = url.searchParams.get('full') === '1'
        const summarize = (turn) => full ? turn : ({ ...turn, checkpoint: turn.checkpoint ? { phase: turn.checkpoint.phase, step: turn.checkpoint.step, savedAt: turn.checkpoint.savedAt } : null })
        return sendJson(res, 200, {
          ok: true,
          turns: (this.durable?.listTurns({ limit: 100 }) ?? []).map(summarize),
          jobs: this.durable?.listJobs({ limit: 100 }) ?? [],
          approvals: this.durable?.listApprovals({ limit: 100 }) ?? [],
          approvalGrants: this.durable?.listApprovalGrants({ limit: 100 }) ?? [],
          events: this.durable?.listEvents({ limit: 100 }) ?? [],
          queues: this.runner.queues ? [...this.runner.queues].map(([botId, queue]) => ({ botId, size: queue.length })) : []
        })
      }
      if (req.method === 'GET' && pathname.startsWith('/bots-api/jobs/')) {
        const jobId = pathname.slice('/bots-api/jobs/'.length)
        const job = this.runner.getJob(jobId)
        return job ? sendJson(res, 200, { ok: true, job }) : sendJson(res, 404, { ok: false, error: 'job não encontrado' })
      }
      if (req.method === 'GET' && pathname === '/bots-api/audit') {
        const limit = Math.min(1000, Math.max(1, Number(url.searchParams.get('limit')) || 200))
        return sendJson(res, 200, {
          audit: this.store.state.audit.slice(-limit).reverse(),
          actions: this.store.state.actions.slice(-Math.min(limit, 300)).reverse(),
          approvals: this.confirmations.list()
        })
      }
      if (req.method === 'GET' && pathname === '/bots-api/present-download') {
        return this.presentedDownload(req, res)
      }
      if (req.method === 'GET' && pathname.startsWith('/bots-api/artifacts/')) {
        return this.handleArtifact(pathname.slice('/bots-api/artifacts/'.length), res, new URL(req.url, 'http://x').searchParams.get('download') === '1')
      }
      if (req.method === 'GET' && pathname.startsWith('/bots-api/uploads/')) {
        return this.handleUpload(pathname.slice('/bots-api/uploads/'.length), res, new URL(req.url, 'http://x').searchParams.get('download') === '1')
      }
      const capabilitiesMatch = /^\/bots-api\/bots\/([^/]+)\/capabilities$/u.exec(pathname)
      if (req.method === 'GET' && capabilitiesMatch) {
        const bot = this.store.getBot(capabilitiesMatch[1])
        if (!bot) return sendJson(res, 404, { ok: false, error: 'bot não encontrado' })
        return sendJson(res, 200, { ok: true, capabilities: this.runner.capabilities(bot) })
      }
      const memoryMatch = /^\/bots-api\/bots\/([^/]+)\/memories$/u.exec(pathname)
      if (req.method === 'GET' && memoryMatch) {
        const bot = this.store.getBot(memoryMatch[1])
        if (!bot) return sendJson(res, 404, { ok: false, error: 'bot não encontrado' })
        return sendJson(res, 200, { ok: true, memories: this.store.getMemories(bot.id) })
      }
      const routineMatch = /^\/bots-api\/bots\/([^/]+)\/routines$/u.exec(pathname)
      if (req.method === 'GET' && routineMatch) {
        const bot = this.store.getBot(routineMatch[1])
        if (!bot) return sendJson(res, 404, { ok: false, error: 'bot não encontrado' })
        return sendJson(res, 200, { ok: true, routines: this.store.listRoutines(bot.id) })
      }
      const resumeMatch = req.method === 'POST' ? /^\/bots-api\/runtime\/turns\/([^/]+)\/resume$/u.exec(pathname) : null
      if (resumeMatch) {
        if (!req.headers['x-bots-client']) return sendText(res, 403, 'missing client header')
        const body = await readBody(req)
        try {
          const result = await this.runner.resumeTurn(decodeURIComponent(resumeMatch[1]), { force: body?.force === true })
          return sendJson(res, 200, { ok: true, result: { text: result.text, turnId: result.turnId } })
        } catch (error) {
          return sendJson(res, 409, { ok: false, error: error instanceof Error ? error.message : String(error) })
        }
      }
      if (req.method === 'POST' && pathname === '/bots-api/mcp/config') {
        if (!req.headers['x-bots-client']) return sendText(res, 403, 'missing client header')
        const body = await readBody(req)
        this.mcp.setEnabled(Boolean(body?.enabled))
        return sendJson(res, 200, { ok: true, mcp: this.mcp.publicConfig() })
      }
      if (req.method === 'POST' && pathname === '/bots-api/mcp/clients') {
        if (!req.headers['x-bots-client']) return sendText(res, 403, 'missing client header')
        const body = await readBody(req)
        const created = this.mcp.createClient({ name: body?.name, botIds: body?.botIds, tools: body?.tools })
        return sendJson(res, 200, { ok: true, token: created.token, client: created.client, mcp: this.mcp.publicConfig() })
      }
      const mcpRevoke = req.method === 'POST' ? /^\/bots-api\/mcp\/clients\/([^/]+)\/revoke$/u.exec(pathname) : null
      if (mcpRevoke) {
        if (!req.headers['x-bots-client']) return sendText(res, 403, 'missing client header')
        return sendJson(res, this.mcp.revokeClient(decodeURIComponent(mcpRevoke[1])) ? 200 : 404, { ok: true, mcp: this.mcp.publicConfig() })
      }
      if (req.method !== 'POST') return sendText(res, 405, 'method not allowed')
      if (!req.headers['x-bots-client']) return sendText(res, 403, 'missing client header')
      const body = await readBody(req)
      return await this.handlePost(pathname, body, res)
    } catch (error) {
      this.logger?.warn?.(`bots api: ${String(error)}`)
      if (!res.headersSent) sendJson(res, 400, { ok: false, error: error instanceof Error ? error.message : String(error) })
      else try { res.end() } catch {}
    }
  }

  handleEvents(req, res) {
    const url = new URL(req.url, 'http://localhost')
    const headerId = Number(req.headers['last-event-id'])
    const queryId = Number(url.searchParams.get('lastEventId'))
    const lastEventId = Math.max(0, Number.isFinite(headerId) && headerId > 0 ? headerId : Number.isFinite(queryId) ? queryId : 0)
    sseHead(res)
    this.clients.add(res)
    let replayed = 0
    if (lastEventId > 0) {
      try {
        const rows = this.runner.runtimeDb.listEvents({ after: lastEventId, stream: true, limit: 5000, order: 'asc' })
        for (const row of rows) {
          sseSend(res, { ...row.payload, seq: row.seq, at: row.payload?.at ?? row.at }, row.seq)
          replayed += 1
        }
      } catch {}
    }
    sseSend(res, { type: 'hello', at: now(), replayed, lastEventId })
    const ping = setInterval(() => {
      try {
        res.write(': ping\n\n')
        sseSend(res, { type: 'heartbeat', at: now() })
      } catch {}
    }, 15000)
    ping.unref?.()
    req.on('close', () => {
      clearInterval(ping)
      this.clients.delete(res)
    })
  }

  handleDesktopStream(req, res) {
    sseHead(res)
    this.desktopClients.add(res)
    sseSend(res, { type: 'desktop.lock', desktop: this.desktop.state() })
    if (!this.desktopTimer) {
      this.desktopTimer = setInterval(() => void this.captureDesktopFrame(), 300)
      this.desktopTimer.unref?.()
    }
    req.on('close', () => {
      this.desktopClients.delete(res)
      if (this.desktopClients.size === 0 && this.desktopTimer) {
        clearInterval(this.desktopTimer)
        this.desktopTimer = null
      }
    })
  }

  async captureDesktopFrame() {
    if (this.desktopClients.size === 0) return
    if (!this.desktop.started) return
    if (this.desktop.frameBusy) return
    this.desktop.frameBusy = true
    try {
      const jpeg = await this.desktop.captureJpeg(1000, 62)
      const frame = {
        type: 'desktop.frame',
        at: now(),
        data: jpeg.toString('base64'),
        width: 1000,
        height: 563,
        lock: this.desktop.state()
      }
      for (const res of this.desktopClients) sseSend(res, frame)
    } catch {
      // desktop may be starting or shutting down
    } finally {
      this.desktop.frameBusy = false
    }
  }

  async handleArtifact(id, res, download = false) {
    if (!/^[A-Za-z0-9_.-]+$/u.test(id) || id.includes('..')) return sendText(res, 400, 'bad artifact')
    const file = this.store.artifactPath(id)
    try {
      const data = await fs.readFile(file)
      const ext = path.extname(id).toLowerCase()
      const type = ext === '.png' ? 'image/png' : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : 'application/octet-stream'
      res.writeHead(200, {
        'content-type': type,
        'content-disposition': `${download ? 'attachment' : 'inline'}; filename="${path.basename(id)}"`,
        'cache-control': 'private, max-age=300',
        'x-content-type-options': 'nosniff'
      })
      res.end(data)
    } catch {
      sendText(res, 404, 'not found')
    }
  }

  metricsSnapshot() {
    const bots = this.store.listBots()
    const runnerMetrics = this.runner.metricsSnapshot()
    const counts = this.runner.runtimeDb.counts()
    const projects = this.runner.runtimeDb.ledger({ limit: 50 })
    const turns = this.durable?.listTurns({ limit: 500 }) ?? []
    const durations = turns.filter((turn) => turn.startedAt && turn.endedAt).map((turn) => Number(turn.endedAt) - Number(turn.startedAt))
    const approvals = this.durable?.listApprovals({ limit: 500 }) ?? []
    return {
      at: now(),
      uptimeSeconds: Math.round(process.uptime()),
      process: { pid: process.pid, rssBytes: process.memoryUsage().rss },
      turns: { ...runnerMetrics.turns, completedDurations: durations.length, avgDurationMs: durations.length ? Math.round(durations.reduce((sum, value) => sum + value, 0) / durations.length) : 0 },
      jobs: runnerMetrics.jobs,
      queues: runnerMetrics.queues,
      budgets: this.runner.taskBudget.summary(),
      approvals: {
        total: approvals.length,
        pending: approvals.filter((item) => item.status === 'pending').length,
        granted: this.durable?.listApprovalGrants({ limit: 500 }).length ?? 0
      },
      projects: projects.reduce((acc, project) => ({
        total: acc.total + project.summary.total,
        running: acc.running + project.summary.running,
        completed: acc.completed + project.summary.completed,
        failed: acc.failed + project.summary.failed
      }), { total: 0, running: 0, completed: 0, failed: 0 }),
      counts,
      bots: bots.map((bot) => ({ id: bot.id, name: bot.name, status: this.runner.statusFor(bot).status, cost: this.runner.costFor(bot.id) }))
    }
  }

  handleMetrics(res, url) {
    const metrics = this.metricsSnapshot()
    if (url.searchParams.get('format') === 'prometheus') {
      const lines = [
        '# HELP dsh_bots_turns_started Total de turnos iniciados.',
        '# TYPE dsh_bots_turns_started counter',
        `dsh_bots_turns_started ${metrics.turns.started}`,
        '# TYPE dsh_bots_turns_completed counter',
        `dsh_bots_turns_completed ${metrics.turns.completed}`,
        '# TYPE dsh_bots_turns_failed counter',
        `dsh_bots_turns_failed ${metrics.turns.failed}`,
        '# TYPE dsh_bots_jobs gauge',
        ...Object.entries(metrics.jobs.byStatus ?? {}).map(([status, count]) => `dsh_bots_jobs{status="${status}"} ${count}`),
        '# TYPE dsh_bots_approvals_pending gauge',
        `dsh_bots_approvals_pending ${metrics.approvals.pending}`,
        '# TYPE dsh_bots_tasks gauge',
        ...Object.entries(metrics.counts.tasks ?? {}).map(([status, count]) => `dsh_bots_tasks{status="${status}"} ${count}`),
        '# TYPE dsh_bots_events_total counter',
        `dsh_bots_events_total{stream="stream"} ${metrics.counts.events.stream ?? 0}`,
        `dsh_bots_events_total{stream="internal"} ${metrics.counts.events.internal ?? 0}`
      ]
      res.writeHead(200, { 'content-type': 'text/plain; version=0.0.4; charset=utf-8', 'cache-control': 'no-store' })
      return res.end(`${lines.join('\n')}\n`)
    }
    return sendJson(res, 200, { ok: true, metrics })
  }

  auditReport() {
    const audit = this.store.state.audit ?? []
    const byKind = {}
    const byRisk = {}
    for (const entry of audit) {
      byKind[entry.kind] = (byKind[entry.kind] ?? 0) + 1
      if (entry.risk) byRisk[entry.risk] = (byRisk[entry.risk] ?? 0) + 1
    }
    const approvals = this.durable?.listApprovals({ limit: 1000 }) ?? []
    const tasks = this.runner.runtimeDb.listTasks({ limit: 2000 })
    return {
      generatedAt: now(),
      auditEntries: audit.length,
      actions: (this.store.state.actions ?? []).length,
      byKind,
      byRisk,
      approvals: {
        total: approvals.length,
        pending: approvals.filter((item) => item.status === 'pending').length,
        approved: approvals.filter((item) => item.status === 'approved').length,
        denied: approvals.filter((item) => ['denied', 'expired'].includes(item.status)).length,
        threadGrants: this.durable?.listApprovalGrants({ limit: 1000 }).length ?? 0
      },
      tasks: {
        total: tasks.length,
        blocked: tasks.filter((task) => task.status === 'blocked').length,
        failed: tasks.filter((task) => ['failed', 'cancelled'].includes(task.status)).length,
        completed: tasks.filter((task) => task.status === 'completed').length
      },
      recentRisk: audit.filter((entry) => entry.risk).slice(-50).reverse(),
      metrics: this.metricsSnapshot()
    }
  }

  async bootstrap() {
    const bots = this.store.listBots()
    const groups = this.store.listGroups()
    const messages = {}
    for (const bot of bots) messages[chatKeyForBot(bot.id)] = this.store.getMessages(chatKeyForBot(bot.id), 80)
    for (const group of groups) messages[chatKeyForGroup(group.id)] = this.store.getMessages(chatKeyForGroup(group.id), 80)
    let models = []
    try {
      const providers = this.ctx.llm?.adapters ? [...this.ctx.llm.adapters.keys()] : []
      for (const provider of providers) {
        try {
          const list = await this.ctx.llm.listModels(provider)
          if (list.length > 0) models.push({ id: provider, name: provider, models: list })
        } catch {}
      }
    } catch {}
    return {
      ok: true,
      at: now(),
      version: this.version,
      bots: bots.map((bot) => ({ ...publicBot(bot, this.runner), memoryCount: this.store.getMemories(bot.id).length })),
      executions: Object.fromEntries(bots.map((bot) => [bot.id, this.runner.getExecution(bot.id)]).filter(([, execution]) => execution)),
      mcp: this.mcp.publicConfig(),
      groups: groups.map(publicGroup),
      messages,
      statuses: this.runner.statusMap(),
      lock: this.desktop.state(),
      kill: this.runner.killSwitch,
      approvals: this.confirmations.list(),
      approvalGrants: this.durable?.listApprovalGrants({ limit: 100 }) ?? [],
      audit: this.store.state.audit.slice(-120).reverse(),
      actions: this.store.state.actions.slice(-80).reverse(),
      routines: this.store.listRoutines(),
      interbot: this.store.listInterbot(250),
      settings: this.store.settings(),
      models,
      toolNames: TOOL_NAMES,
      runtime: {
        turns: (this.durable?.listTurns({ limit: 50 }) ?? []).map((turn) => ({ ...turn, checkpoint: turn.checkpoint ? { phase: turn.checkpoint.phase, step: turn.checkpoint.step, savedAt: turn.checkpoint.savedAt } : null })),
        jobs: this.runner.listJobs({ limit: 50 }),
        approvals: this.durable?.listApprovals({ limit: 50 }) ?? [],
        approvalGrants: this.durable?.listApprovalGrants({ limit: 50 }) ?? [],
        metrics: this.runner.metricsSnapshot(),
        budgets: this.runner.taskBudget.summary()
      }
    }
  }

  async handlePost(pathname, body, res) {
    const parts = pathname.split('/').filter(Boolean)
    if (parts[0] !== 'bots-api') return sendText(res, 404, 'not found')
    if (parts[1] === 'runtime' && parts[2] === 'tasks' && parts[4] === 'budget') {
      const task = this.runner.taskBudget.get(decodeURIComponent(parts[3]))
      if (!task) return sendJson(res, 404, { ok: false, error: 'tarefa não encontrada' })
      const grants = {
        tokens: Number(body?.tokens) || undefined,
        modelCalls: Number(body?.modelCalls) || undefined,
        toolCalls: Number(body?.toolCalls) || undefined,
        costUsd: Number(body?.costUsd) || undefined,
        activeMs: Number(body?.activeMs) || undefined,
        waitMs: Number(body?.waitMs) || undefined,
        agents: Number(body?.agents) || undefined
      }
      const updated = this.runner.taskBudget.grant(task.taskId, grants, { authorized: body?.authorized !== false, reason: body?.reason ?? 'orçamento ampliado pelo humano' })
      return sendJson(res, 200, { ok: true, task: updated ? this.runner.taskBudget.snapshot(updated.taskId) : this.runner.taskBudget.snapshot(task.taskId) })
    }
    const [, resource, id, action] = parts

    if (resource === 'bots' && !id) return this.createBot(body, res)
    if (resource === 'bots' && id === 'import') return this.importBot(body, res)
    if (resource === 'bots' && id) {
      if (action === 'messages') return this.sendDirect(id, body, res)
      if (action === 'delete') return this.deleteBot(id, res)
      if (action === 'pause') return this.controlBot(id, 'pause', res)
      if (action === 'resume') return this.controlBot(id, 'resume', res)
      if (action === 'stop') return this.controlBot(id, 'stop', res)
      if (action === 'permission') {
        if (parts[4] === 'password') return this.permissionPassword(id, body, res)
        return this.setPermission(id, body, res)
      }
      if (action === 'duplicate') return this.duplicateBot(id, res)
      if (action === 'export') return this.exportBot(id, res)
      if (action === 'memories') return this.memories(id, body, res)
      if (action === 'routines') return this.routines(id, body, res)
      return this.updateBot(id, body, res)
    }
    if (resource === 'groups' && !id) return this.createGroup(body, res)
    if (resource === 'groups' && id) {
      if (action === 'messages') return this.sendGroupMessage(id, body, res)
      if (action === 'delete') return this.deleteGroup(id, res)
      if (action === 'pause') return this.controlGroup(id, 'pause', res)
      if (action === 'resume') return this.controlGroup(id, 'resume', res)
      if (action === 'stop') return this.controlGroup(id, 'stop', res)
      if (action === 'control') return this.controlGroup(id, body.action ?? 'pause', res)
      return this.updateGroup(id, body, res)
    }
    if (resource === 'jobs' && id && action === 'cancel') {
      const ok = this.runner.cancelJob(id, 'cancelado pelo humano')
      return sendJson(res, ok ? 200 : 404, { ok, job: this.runner.getJob(id) })
    }
    if (resource === 'kill') return this.kill(res)
    if (resource === 'resume-all') return this.resumeAll(res)
    if (resource === 'approvals' && id) return this.approve(id, body, res)
    if (resource === 'uploads') return this.upload(body, res)
    if (resource === 'desktop') {
      if (id === 'takeover') return this.takeover(res)
      if (id === 'give-back') return this.giveBack(res)
      if (id === 'input') return this.desktopInput(body, res)
      if (id === 'start') return this.desktopStart(res)
      if (id === 'stop') return this.desktopStop(res)
    }
    if (resource === 'settings') return this.updateSettings(body, res)
    return sendText(res, 404, 'not found')
  }

  createBot(body, res) {
    const input = sanitizeBotInput(body)
    const bot = defaultBot({
      ...input,
      avatar: normalizeAvatar(body.avatar, input.name, 'bot')
    })
    this.store.upsertBot(bot)
    this.broadcast({ type: 'bot.updated', bot: publicBot(bot, this.runner) })
    return sendJson(res, 200, { ok: true, bot: publicBot(bot, this.runner) })
  }

  async updateBot(id, body, res) {
    const bot = this.store.getBot(id)
    if (!bot) return sendJson(res, 404, { ok: false, error: 'bot não encontrado' })
    const input = sanitizeBotInput({ ...bot, ...body })
    const sensitiveChanged = safeJson(input.disabledTools) !== safeJson(bot.disabledTools)
      || safeJson(input.model) !== safeJson(bot.model)
      || input.computerUse !== bot.computerUse
    Object.assign(bot, input, {
      avatar: body.avatar ? normalizeAvatar(body.avatar, input.name, id) : bot.avatar,
      paused: body.paused === undefined ? bot.paused : Boolean(body.paused)
    })
    if (sensitiveChanged) {
      this.runner.cancelTurn(bot.id)
      bot.sessionId = null
    }
    this.store.upsertBot(bot)
    this.broadcast({ type: 'bot.updated', bot: publicBot(bot, this.runner) })
    return sendJson(res, 200, { ok: true, bot: publicBot(bot, this.runner) })
  }

  deleteBot(id, res) {
    const bot = this.store.getBot(id)
    if (!bot) return sendJson(res, 404, { ok: false, error: 'bot não encontrado' })
    this.runner.cancelTurn(id)
    this.runner.releaseComputer(id, 'bot apagado')
    this.store.deleteBot(id)
    this.broadcast({ type: 'bot.deleted', botId: id })
    return sendJson(res, 200, { ok: true })
  }

  async setPermission(id, body, res) {
    const bot = this.store.getBot(id)
    if (!bot) return sendJson(res, 404, { ok: false, error: 'bot não encontrado' })
    const level = String(body?.level ?? '')
    if (!['read', 'write', 'root'].includes(level)) return sendJson(res, 400, { ok: false, error: 'nível inválido' })
    if (level === 'root') {
      if (typeof process.getuid === 'function' && process.getuid() === 0) {
        bot.permissionLevel = 'root'
        bot.accessMode = 'full'
        this.store.upsertBot(bot)
        this.broadcast({ type: 'bot.updated', bot: publicBot(bot, this.runner) })
        return sendJson(res, 200, { ok: true, level, message: 'root já ativo no processo' })
      }
      const checked = await sudoNoPassword()
      if (!checked.ok) return sendJson(res, 200, { ok: false, needsPassword: true, level, error: 'sudo pede senha' })
    }
    if (level === 'read' || level === 'write') {
      try {
        await fs.access(this.store.sharedWorkspace(), level === 'read' ? fsConstants.R_OK : fsConstants.W_OK)
      } catch {
        return sendJson(res, 400, { ok: false, error: level === 'read' ? 'workspace sem permissão de leitura' : 'workspace sem permissão de escrita' })
      }
    }
    bot.permissionLevel = level
    bot.accessMode = level === 'root' ? 'full' : 'confirm'
    this.store.upsertBot(bot)
    this.store.addAudit({ kind: 'permission', botId: bot.id, tool: 'permission', args: { level }, risk: level === 'root' ? 'root' : null, result: level })
    this.broadcast({ type: 'bot.updated', bot: publicBot(bot, this.runner) })
    return sendJson(res, 200, { ok: true, level, message: level === 'root' ? 'root liberado (sudo em cache)' : `permissão ${level} ativa` })
  }

  async permissionPassword(id, body, res) {
    const bot = this.store.getBot(id)
    if (!bot) return sendJson(res, 404, { ok: false, error: 'bot não encontrado' })
    const password = String(body?.password ?? '')
    if (!password) return sendJson(res, 400, { ok: false, error: 'senha vazia' })
    const checked = await sudoWithPassword(password)
    if (!checked.ok) return sendJson(res, 401, { ok: false, error: checked.error || 'senha recusada pelo sudo' })
    bot.permissionLevel = 'root'
    bot.accessMode = 'full'
    this.store.upsertBot(bot)
    this.store.addAudit({ kind: 'permission', botId: bot.id, tool: 'permission', args: { level: 'root' }, risk: 'root', result: 'root liberado via senha sudo' })
    this.broadcast({ type: 'bot.updated', bot: publicBot(bot, this.runner) })
    return sendJson(res, 200, { ok: true, level: 'root', message: 'root liberado; sudo em cache' })
  }

  controlBot(id, action, res) {
    const bot = this.store.getBot(id)
    if (!bot) return sendJson(res, 404, { ok: false, error: 'bot não encontrado' })
    if (action === 'pause') this.runner.pauseBot(id)
    else if (action === 'stop') this.runner.stopTurn(id)
    else this.runner.resumeBot(id)
    this.broadcast({ type: 'bot.updated', bot: publicBot(this.store.getBot(id), this.runner) })
    return sendJson(res, 200, { ok: true })
  }

  duplicateBot(id, res) {
    const source = this.store.getBot(id)
    if (!source) return sendJson(res, 404, { ok: false, error: 'bot não encontrado' })
    const bot = defaultBot({
      ...source,
      id: undefined,
      name: `${source.name} (cópia)`,
      sessionId: null,
      paused: false,
      createdAt: now(),
      updatedAt: now()
    })
    bot.avatar = { ...source.avatar, initials: bot.name.slice(0, 2).toUpperCase() }
    this.store.upsertBot(bot)
    this.broadcast({ type: 'bot.updated', bot: publicBot(bot, this.runner) })
    return sendJson(res, 200, { ok: true, bot: publicBot(bot, this.runner) })
  }

  exportBot(id, res) {
    const bot = this.store.getBot(id)
    if (!bot) return sendJson(res, 404, { ok: false, error: 'bot não encontrado' })
    const payload = {
      kind: 'dsh-bot',
      version: 1,
      bot: {
        name: bot.name,
        description: bot.description,
        personality: bot.personality,
        avatar: bot.avatar,
        model: bot.model,
        disabledTools: bot.disabledTools,
        computerUse: bot.computerUse,
        autonomy: bot.autonomy,
        limits: bot.limits
      },
      memories: this.store.getMemories(bot.id).map((item) => ({ text: item.text, source: item.source }))
    }
    return sendJson(res, 200, { ok: true, export: payload })
  }

  importBot(body, res) {
    const payload = body?.kind === 'dsh-bot' ? body.bot : body?.bot
    if (!payload || typeof payload !== 'object') return sendJson(res, 400, { ok: false, error: 'JSON de bot inválido' })
    const input = sanitizeBotInput(payload)
    const bot = defaultBot({ ...input, avatar: normalizeAvatar(payload.avatar, input.name, 'bot') })
    this.store.upsertBot(bot)
    for (const memory of Array.isArray(body.memories) ? body.memories.slice(0, 100) : []) {
      if (typeof memory?.text === 'string' && memory.text.trim()) this.store.addMemory(bot.id, memory.text, 'import')
    }
    this.broadcast({ type: 'bot.updated', bot: publicBot(bot, this.runner) })
    return sendJson(res, 200, { ok: true, bot: publicBot(bot, this.runner) })
  }

  async presentedDownload(req, res) {
    const url = new URL(req.url, 'http://localhost')
    const id = url.searchParams.get('sessionId') ?? ''
    const seq = Number(url.searchParams.get('seq'))
    const index = Number(url.searchParams.get('index'))
    if (!id || !Number.isSafeInteger(seq) || seq < 0 || !Number.isSafeInteger(index) || index < 0) return sendText(res, 400, 'coordenadas inválidas')
    try {
      const read = await this.ctx.sessionQuery.readEvent({ sessionId: id, seq, before: 0, after: 0 })
      const target = read?.target
      const session = read?.session
      const file = target?.type === 'deliverables/presented' ? target.data?.files?.[index] : null
      if (!file || typeof file.path !== 'string') return sendText(res, 404, 'arquivo apresentado não encontrado')
      const scope = { sessionId: id, workspaceRoot: session?.cwd ?? this.ctx.sandboxPolicy.workspaceRoot }
      await this.ctx.workspaceFiles.stat(scope, file.path)
      const bytes = await this.ctx.workspaceFiles.readBytes(scope, file.path, {})
      const name = path.basename(file.path)
      const ext = path.extname(name).toLowerCase()
      const types = { '.zip': 'application/zip', '.tgz': 'application/gzip', '.gz': 'application/gzip', '.sh': 'text/x-shellscript; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.pdf': 'application/pdf', '.json': 'application/json; charset=utf-8', '.csv': 'text/csv; charset=utf-8' }
      res.writeHead(200, {
        'content-type': types[ext] ?? 'application/octet-stream',
        'content-length': bytes.data.length,
        'content-disposition': `attachment; filename="${name.replace(/["\r\n]/gu, '_')}"`,
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff'
      })
      res.end(bytes.data)
    } catch {
      sendText(res, 404, 'arquivo indisponível')
    }
  }

  async upload(body, res) {
    try {
      const name = asString(body?.name, 200, 'arquivo')
      const mediaType = asString(body?.mediaType, 120, 'application/octet-stream')
      const raw = String(body?.data ?? '')
      const base64 = raw.includes(',') ? raw.slice(raw.indexOf(',') + 1) : raw
      const buffer = Buffer.from(base64, 'base64')
      if (!buffer.length) return sendJson(res, 400, { ok: false, error: 'arquivo vazio' })
      if (buffer.length > 10 * 1024 * 1024) return sendJson(res, 413, { ok: false, error: 'arquivo maior que 10 MB' })
      const meta = await this.store.saveUpload(buffer, name, mediaType)
      return sendJson(res, 200, { ok: true, upload: this.store.publicUpload(meta) })
    } catch (error) {
      return sendJson(res, 400, { ok: false, error: error instanceof Error ? error.message : String(error) })
    }
  }

  async handleUpload(id, res, download = false) {
    const meta = this.store.getUpload(String(id))
    if (!meta) return sendText(res, 404, 'upload não encontrado')
    try {
      const buffer = await fs.readFile(meta.file)
      res.writeHead(200, {
        'content-type': meta.mediaType || 'application/octet-stream',
        'content-length': buffer.length,
        'content-disposition': `${download ? 'attachment' : 'inline'}; filename="${String(meta.name).replace(/["\r\n]/gu, '_')}"`,
        'cache-control': 'private, max-age=3600',
        'x-content-type-options': 'nosniff'
      })
      res.end(buffer)
    } catch {
      sendText(res, 404, 'arquivo não encontrado')
    }
  }

  attachmentsFromBody(body) {
    const list = Array.isArray(body?.attachments) ? body.attachments.slice(0, 10) : []
    return list.map((item) => {
      const meta = this.store.getUpload(String(item?.id ?? ''))
      if (!meta) return null
      return {
        ...this.store.publicUpload(meta),
        path: meta.file
      }
    }).filter(Boolean)
  }

  attachmentPrompt(attachments) {
    if (!attachments?.length) return ''
    return `\n\nANEXOS DO HUMANO:\n${attachments.map((item) => `- ${item.name} (${item.mediaType}, ${item.size} bytes) em ${item.path}`).join('\n')}\nUse a ferramenta read quando for texto; imagens podem ser abertas/inspecionadas no desktop se necessário.`
  }

  isStatusQuery(text) {
    return /(?:em que p[ée]|status|andamento|como (?:est[áa]|t[áa](?: indo)?)|o que (?:est[áa]|t[áa]) fazendo|trav(?:ou|ado)|demorando|progresso|concluiu|andando|finaliz(?:ando|ou|ar)|termin(?:ou|ando|ar)|acab(?:ou|ando))/iu.test(String(text ?? ''))
  }

  buildStatusReport(bot) {
    const active = this.store.listBots()
      .filter((item) => this.runner.controllers?.has(item.id))
      .map((item) => {
        const status = this.runner.statusFor(item)
        const task = status.task || status.label || 'trabalhando'
        const seconds = Math.max(1, Math.round((Date.now() - (status.since ?? Date.now())) / 1000))
        return `- ${item.name}: ${task} (${seconds}s)`
      })
    const recent = this.store.listInterbot(250)
      .filter((item) => item.fromBotId === bot.id || item.toBotId === bot.id)
      .slice(-4)
      .map((item) => `- ${item.fromName} → ${item.toName}: ${String(item.text ?? '').replace(/\s+/gu, ' ').slice(0, 180)}`)
    const parts = ['Ainda estou trabalhando — não parei.', '']
    parts.push(active.length ? `Em execução:\n${active.join('\n')}` : 'Nenhum bot ativo no momento.')
    parts.push('')
    parts.push(recent.length ? `Últimas trocas:\n${recent.join('\n')}` : 'Nenhuma troca entre bots ainda.')
    parts.push('', 'Pode continuar escrevendo; eu respondo sem interromper o trabalho.')
    return parts.join('\n')
  }

  async sendDirect(id, body, res) {
    const bot = this.store.getBot(id)
    if (!bot) return sendJson(res, 404, { ok: false, error: 'bot não encontrado' })
    const attachments = this.attachmentsFromBody(body)
    const text = asString(body.text, 12000, '')
    if (!text && attachments.length === 0) return sendJson(res, 400, { ok: false, error: 'mensagem vazia' })
    if (this.runner.killSwitch) return sendJson(res, 409, { ok: false, error: 'kill switch ativo' })
    const chatKey = chatKeyForBot(bot.id)
    const human = this.store.addMessage(defaultMessage({
      chatKey,
      botId: bot.id,
      author: { type: 'human', id: 'human', name: 'Você' },
      text,
      replyTo: body.replyTo ?? null,
      attachments
    }))
    this.broadcast({ type: 'message', message: human })
    const intent = classifyInput(text)
    if (intent.kind === 'cancel' && (this.runner.controllers?.has(bot.id) || (this.runner.queues?.get(bot.id)?.length ?? 0) > 0)) {
      this.runner.cancelTurn(bot.id, 'cancelado pelo humano')
      return sendJson(res, 200, { ok: true, message: human, cancelled: true })
    }
    if (intent.kind === 'steer' && this.runner.controllers?.has(bot.id)) {
      const guidance = this.runner.steerExecution(bot.id, text)
      if (guidance) return sendJson(res, 200, { ok: true, message: human, guidance: true, executionId: guidance.executionId, guidanceId: guidance.id })
    }
    if (intent.kind === 'status' && (this.runner.controllers?.has(bot.id) || (this.runner.queues?.get(bot.id)?.length ?? 0) > 0)) {
      const report = this.store.addMessage(defaultMessage({
        chatKey,
        botId: bot.id,
        author: { type: 'bot', id: bot.id, name: bot.name },
        text: this.buildStatusReport(bot),
        meta: { statusReport: true }
      }))
      this.broadcast({ type: 'message', message: report })
      return sendJson(res, 200, { ok: true, message: human, status: report })
    }
    const execution = this.runner.getExecution(bot.id)
    if (execution) {
      void this.runner.converseWhileBusy(bot, { text, chatKey }).catch(() => {})
      return sendJson(res, 200, { ok: true, message: human, conversation: true, execution })
    }
    void this.runDirect(bot, text, chatKey, attachments)
    return sendJson(res, 200, { ok: true, message: human })
  }

  directTargets(bot, text) {
    const body = String(text ?? '').toLowerCase()
    if (!body) return []
    return this.store.listBots()
      .filter((other) => other.id !== bot.id)
      .filter((other) => new RegExp(`(^|[^\\p{L}\\p{N}])@?${other.name.toLowerCase().replace(/[.*+?^${}()|[\\]\\]/g, '\\$&')}([^\\p{L}\\p{N}]|$)`, 'iu').test(body))
      .slice(0, 3)
  }

  async deliverableAttachments(text, bot, chatKey) {
    const urls = [...String(text ?? '').matchAll(/https?:\/\/[^\s)\]]+\.(?:mp4|webm|mov|mkv|pdf|png|jpe?g|webp|mp3|wav|txt|md)(?:\?[^\s)\]]*)?/giu)].slice(0, 2)
    const out = []
    for (const match of urls) {
      const url = match[0]
      // Evita SSRF: só anexa arquivos servidos por localhost/rede privada.
      let parsed
      try { parsed = new URL(url) } catch { continue }
      if (!/^(127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/u.test(parsed.hostname)) continue
      const name = decodeURIComponent(parsed.pathname.split('/').pop() || 'arquivo')
      if (this.store.getMessages(chatKey, 30).some((message) => message.attachments?.some((item) => item.name === name))) continue
      try {
        const response = await fetch(url, { signal: AbortSignal.timeout(15000) })
        if (!response.ok) continue
        const buffer = Buffer.from(await response.arrayBuffer())
        if (!buffer.length || buffer.length > 200 * 1024 * 1024) continue
        const ext = path.extname(name).toLowerCase()
        const mediaType = ({ '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.mkv': 'video/x-matroska', '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.txt': 'text/plain', '.md': 'text/markdown' })[ext] ?? 'application/octet-stream'
        const upload = await this.store.saveUpload(buffer, name, mediaType)
        out.push(this.store.publicUpload(upload))
      } catch {}
    }
    return out
  }

  async runDirect(bot, text, chatKey, attachments = []) {
    const targets = this.directTargets(bot, text)
    if (targets.length > 0) {
      this.broadcast({ type: 'direct.typing', botId: bot.id, name: bot.name, typing: true })
      this.runner.setStatus(bot.id, 'thinking', { task: `consultando ${targets.map((target) => target.name).join(', ')}` })
      try {
        let forwarded = text
        try {
          const compose = await this.runner.runTurn(bot, {
            prompt: `O humano pediu para você falar com ${targets.map((target) => target.name).join(', ')}.\nMensagem do humano: "${text}"\n\nEscreva APENAS a mensagem que você enviaria diretamente para ${targets.length === 1 ? targets[0].name : 'esses bots'}, como uma pergunta ou pedido curto e natural. Não responda ao humano agora. Não use ferramentas.`,
            chatKey,
            kind: 'direct-mention-compose',
            disableInterbot: true
          })
          if (compose?.text?.trim()) forwarded = compose.text.trim()
        } catch {}
        forwarded = forwarded.replace(/@/g, '').trim() || text.replace(/@/g, '').trim()
        const answers = []
        for (const target of targets) {
          let answer = ''
          try {
            answer = await this.runner.sendInterbot(bot, target, forwarded, { wait: true, threadId: chatKey }) ?? ''
          } catch (error) {
            answer = `(falha ao falar com ${target.name}: ${error instanceof Error ? error.message : String(error)})`
          }
          answers.push({ target, answer: answer.trim() })
        }
        const history = this.store.getMessages(chatKey, 24)
          .map((message) => `${message.author.type === 'human' ? 'Humano' : message.author.name}: ${message.text}${message.attachments?.length ? ` [anexos: ${message.attachments.map((item) => item.name).join(', ')}]` : ''}`)
          .join('\n')
        const relay = answers.map(({ target, answer }) => `${target.name} respondeu:\n${answer || '(sem resposta)'}`).join('\n\n')
        const prompt = `Chat 1:1 entre o humano e ${bot.name}.
HISTÓRICO RECENTE:
${history}

O humano mencionou e pediu para falar com: ${answers.map(({ target }) => target.name).join(', ')}.
Eu já enviei a mensagem e recebi:

${relay}

Agora responda ao humano como ${bot.name}. Confirme que falou com ${answers.map(({ target }) => target.name).join(', ')} e inclua a resposta recebida, no formato "${answers[0]?.target.name ?? 'bot'} respondeu: ...". Não chame send_bot_message de novo para esses bots.`
        const result = await this.runner.runTurn(bot, { prompt, chatKey, kind: 'direct-mention-relay', disableInterbot: true })
        if (!result?.stopped) {
          const textOut = String(result.text ?? '').trim()
          if (textOut) {
            const outAttachments = result.artifact ? [{ kind: 'screenshot', artifact: result.artifact, url: `/bots-api/artifacts/${result.artifact}` }] : []
            const message = this.store.addMessage(defaultMessage({
              chatKey,
              botId: bot.id,
              author: { type: 'bot', id: bot.id, name: bot.name },
              text: redact(textOut),
              attachments: outAttachments,
              meta: { turnId: result.turnId, usage: result.usage, toolCalls: result.toolCalls, trace: result.trace, relayed: answers.map(({ target }) => target.id) }
            }))
            this.broadcast({ type: 'message', message })
          }
        }
      } catch (error) {
        const message = this.store.addMessage(defaultMessage({
          chatKey,
          botId: bot.id,
          author: { type: 'system', id: 'system', name: 'Sistema' },
          text: `Erro ao responder: ${error instanceof Error ? error.message : String(error)}`
        }))
        this.broadcast({ type: 'message', message })
      } finally {
        this.broadcast({ type: 'direct.typing', botId: bot.id, name: bot.name, typing: false })
      }
      return
    }
    this.broadcast({ type: 'direct.typing', botId: bot.id, name: bot.name, typing: true })
    try {
      const history = this.store.getMessages(chatKey, 24)
        .map((message) => `${message.author.type === 'human' ? 'Humano' : bot.name}: ${message.text}${message.attachments?.length ? ` [anexos: ${message.attachments.map((item) => item.name).join(', ')}]` : ''}`)
        .join('\n')
      const prompt = `Chat 1:1 entre o humano e ${bot.name}.
HISTÓRICO RECENTE:
${history}${this.attachmentPrompt(attachments)}

Responda à mensagem mais recente do humano com naturalidade e personalidade. Use ferramentas quando precisar. Se usar o computador, relate o que fez e o que viu.`
      const executionTurn = this.durable?.createTurn({
        botId: bot.id,
        kind: 'direct',
        chatKey,
        prompt,
        meta: { source: 'direct' }
      })
      const resultPromise = this.runner.runTurn(bot, { prompt, chatKey, kind: 'direct', turnId: executionTurn?.id ?? null })
      const result = await resultPromise
      if (result?.stopped) {
        const message = this.store.addMessage(defaultMessage({
          chatKey,
          botId: bot.id,
          author: { type: 'system', id: 'system', name: 'Sistema' },
          text: 'Resposta interrompida.'
        }))
        this.broadcast({ type: 'message', message })
        return
      }
      const textOut = String(result.text ?? '').trim()
      if (!textOut) return
      const outAttachments = result.artifact ? [{ kind: 'screenshot', artifact: result.artifact, url: `/bots-api/artifacts/${result.artifact}` }] : []
      const deliverables = await this.deliverableAttachments(textOut, bot, chatKey)
      const message = this.store.addMessage(defaultMessage({
        chatKey,
        botId: bot.id,
        author: { type: 'bot', id: bot.id, name: bot.name },
        text: redact(textOut),
        attachments: [...outAttachments, ...deliverables],
        meta: { turnId: result.turnId, executionId: result.turnId, usage: result.usage, toolCalls: result.toolCalls, trace: result.trace }
      }))
      this.broadcast({ type: 'message', message })
    } catch (error) {
      const raw = error instanceof Error ? error.message : String(error)
      const message = this.store.addMessage(defaultMessage({
        chatKey,
        botId: bot.id,
        author: { type: 'system', id: 'system', name: 'Sistema' },
        text: /cancelad|interrompid/iu.test(raw) ? 'Resposta interrompida.' : `Erro ao responder: ${raw}`
      }))
      this.broadcast({ type: 'message', message })
    } finally {
      this.broadcast({ type: 'direct.typing', botId: bot.id, name: bot.name, typing: false })
    }
  }

  routines(botId, body, res) {
    const bot = this.store.getBot(botId)
    if (!bot) return sendJson(res, 404, { ok: false, error: 'bot não encontrado' })
    if (body?.delete) {
      this.store.deleteRoutine(String(body.delete))
      this.broadcast({ type: 'routine.deleted', id: String(body.delete) })
      return sendJson(res, 200, { ok: true, routines: this.store.listRoutines(botId) })
    }
    if (body?.id) {
      const routine = this.store.getRoutine(String(body.id))
      if (!routine || routine.botId !== botId) return sendJson(res, 404, { ok: false, error: 'rotina não encontrada' })
      if (body.name !== undefined) routine.name = asString(body.name, 120, routine.name)
      if (body.prompt !== undefined) routine.prompt = asString(body.prompt, 8000, '')
      if (body.type !== undefined) routine.type = ['daily', 'weekly', 'every', 'at'].includes(body.type) ? body.type : routine.type
      if (body.time !== undefined) routine.time = asString(body.time, 5, routine.time)
      if (body.weekdays !== undefined) routine.weekdays = asStringArray(body.weekdays, 7, 2).map(Number).filter((d) => d >= 1 && d <= 7)
      if (body.everySeconds !== undefined) routine.everySeconds = toInt(body.everySeconds, routine.everySeconds, 60, 31536000)
      if (body.at !== undefined) routine.at = asString(body.at, 40, '')
      if (body.timeZone !== undefined) routine.timeZone = asString(body.timeZone, 60, routine.timeZone)
      if (body.enabled !== undefined) routine.enabled = Boolean(body.enabled)
      routine.nextRunAt = nextRoutineRun(routine, Date.now())
      this.store.upsertRoutine(routine)
      this.broadcast({ type: 'routine.updated', routine })
      return sendJson(res, 200, { ok: true, routines: this.store.listRoutines(botId) })
    }
    const routine = defaultRoutine({
      botId,
      name: asString(body?.name, 120, 'Nova rotina'),
      prompt: asString(body?.prompt, 8000, ''),
      type: body?.type,
      time: body?.time,
      weekdays: body?.weekdays,
      everySeconds: body?.everySeconds,
      timeZone: asString(body?.timeZone, 60, 'America/Bahia'),
      at: body?.at,
      enabled: body?.enabled !== false
    })
    routine.nextRunAt = nextRoutineRun(routine, Date.now())
    if (!routine.prompt.trim()) return sendJson(res, 400, { ok: false, error: 'descreva o que o bot deve fazer na rotina' })
    this.store.upsertRoutine(routine)
    this.broadcast({ type: 'routine.updated', routine })
    return sendJson(res, 200, { ok: true, routines: this.store.listRoutines(botId) })
  }

  memories(id, body, res) {
    const bot = this.store.getBot(id)
    if (!bot) return sendJson(res, 404, { ok: false, error: 'bot não encontrado' })
    if (body.delete) {
      this.store.deleteMemory(id, String(body.delete))
    } else if (body.text) {
      this.store.addMemory(id, asString(body.text, 4000, ''), 'manual')
    }
    return sendJson(res, 200, { ok: true, memories: this.store.getMemories(id) })
  }

  createGroup(body, res) {
    const members = asStringArray(body.memberBotIds, 50, 80).filter((botId) => this.store.getBot(botId))
    const group = defaultGroup({
      name: asString(body.name, 120, 'Novo grupo'),
      topic: asString(body.topic, 1000, ''),
      memberBotIds: members,
      mode: body.mode === 'free' ? 'free' : 'mention',
      speedMs: body.speedMs,
      maxBotMessages: body.maxBotMessages,
      maxTokens: body.maxTokens,
      avatar: normalizeAvatar(body.avatar, body.name ?? 'Grupo', 'group')
    })
    this.store.upsertGroup(group)
    this.broadcast({ type: 'group.updated', group: publicGroup(group) })
    return sendJson(res, 200, { ok: true, group: publicGroup(group) })
  }

  updateGroup(id, body, res) {
    const group = this.store.getGroup(id)
    if (!group) return sendJson(res, 404, { ok: false, error: 'grupo não encontrado' })
    if (body.name !== undefined) group.name = asString(body.name, 120, group.name)
    if (body.topic !== undefined) group.topic = asString(body.topic, 1000, '')
    if (body.memberBotIds !== undefined) group.memberBotIds = asStringArray(body.memberBotIds, 50, 80).filter((botId) => this.store.getBot(botId))
    if (body.mode !== undefined) group.mode = body.mode === 'free' ? 'free' : 'mention'
    if (body.speedMs !== undefined) group.speedMs = toInt(body.speedMs, group.speedMs, 300, 30000)
    if (body.maxBotMessages !== undefined) group.maxBotMessages = toInt(body.maxBotMessages, group.maxBotMessages, 1, 40)
    if (body.maxTokens !== undefined) group.maxTokens = toInt(body.maxTokens, group.maxTokens, 1000, 100000000)
    if (body.avatar !== undefined) group.avatar = normalizeAvatar(body.avatar, group.name, group.id)
    this.store.upsertGroup(group)
    this.broadcast({ type: 'group.updated', group: publicGroup(group) })
    return sendJson(res, 200, { ok: true, group: publicGroup(group) })
  }

  deleteGroup(id, res) {
    this.groups.stopGroup(id)
    if (!this.store.deleteGroup(id)) return sendJson(res, 404, { ok: false, error: 'grupo não encontrado' })
    this.broadcast({ type: 'group.deleted', groupId: id })
    return sendJson(res, 200, { ok: true })
  }

  controlGroup(id, action, res) {
    if (action === 'resume') {
      this.groups.resumeGroup(id)
      return sendJson(res, 200, { ok: true })
    }
    if (action === 'stop') {
      this.groups.stopGroup(id)
      return sendJson(res, 200, { ok: true })
    }
    this.groups.pauseGroup(id)
    return sendJson(res, 200, { ok: true })
  }

  async sendGroupMessage(id, body, res) {
    const group = this.store.getGroup(id)
    if (!group) return sendJson(res, 404, { ok: false, error: 'grupo não encontrado' })
    const attachments = this.attachmentsFromBody(body)
    const text = asString(body.text, 12000, '')
    if (!text && attachments.length === 0) return sendJson(res, 400, { ok: false, error: 'mensagem vazia' })
    if (this.runner.killSwitch) return sendJson(res, 409, { ok: false, error: 'kill switch ativo' })
    if (group.paused && body.resume === true) this.groups.resumeGroup(id)
    const currentGroup = this.store.getGroup(id) ?? group
    const message = await this.groups.handleHumanMessage(currentGroup, text, {
      replyTo: body.replyTo ?? null,
      mentions: asStringArray(body.mentions, 20, 80),
      attachments
    })
    return sendJson(res, 200, { ok: true, message })
  }

  kill(res) {
    this.runner.stopAll()
    this.groups.pauseAll()
    this.desktop.releaseAll()
    this.broadcast({ type: 'kill', active: true })
    this.broadcast({ type: 'desktop.lock', desktop: this.desktop.state() })
    return sendJson(res, 200, { ok: true, kill: true })
  }

  resumeAll(res) {
    this.runner.resumeAll()
    this.groups.resumeAll()
    this.broadcast({ type: 'kill', active: false })
    return sendJson(res, 200, { ok: true })
  }

  approve(id, body, res) {
    const approved = Boolean(body.approve)
    const scope = body?.scope === 'thread' ? 'thread' : 'call'
    const ok = this.confirmations.resolve(id, approved, '', { scope })
    return sendJson(res, ok ? 200 : 404, { ok, scope: approved ? scope : 'call' })
  }

  async desktopStart(res) {
    try {
      await this.desktop.ensureStarted()
      return sendJson(res, 200, { ok: true, desktop: this.desktop.state() })
    } catch (error) {
      return sendJson(res, 400, { ok: false, error: error instanceof Error ? error.message : String(error) })
    }
  }

  desktopStop(res) {
    this.desktop.releaseAll()
    this.desktop.stop().catch(() => {})
    this.broadcast({ type: 'desktop.stopped', reason: 'manual' })
    return sendJson(res, 200, { ok: true })
  }

  async desktopInput(body, res) {
    if (!this.desktop.human) return sendJson(res, 409, { ok: false, error: 'assuma o controle do desktop antes de enviar entrada' })
    const kind = String(body?.kind ?? '')
    const x = Number(body?.x) || 0
    const y = Number(body?.y) || 0
    try {
      if (kind === 'move') await this.desktop.mouse('move', { x, y })
      else if (kind === 'click') await this.desktop.mouse(body.action === 'right' ? 'right_click' : body.action === 'middle' ? 'middle_click' : 'click', { x, y })
      else if (kind === 'down' || kind === 'up') await this.desktop.pointerButton(kind, body.button, x, y)
      else if (kind === 'scroll') await this.desktop.scrollAt(x, y, body.direction === 'up' ? 'up' : 'down', Math.min(10, Math.max(1, Number(body.amount) || 3)))
      else if (kind === 'key') await this.desktop.key(String(body.keys ?? '').slice(0, 80))
      else if (kind === 'type') await this.desktop.type(String(body.text ?? '').slice(0, 1000))
      else return sendJson(res, 400, { ok: false, error: `entrada desconhecida: ${kind}` })
      return sendJson(res, 200, { ok: true })
    } catch (error) {
      return sendJson(res, 400, { ok: false, error: error instanceof Error ? error.message : String(error) })
    }
  }

  takeover(res) {
    const holder = this.desktop.holder
    if (holder?.botId) this.runner.cancelTurn(holder.botId)
    this.desktop.takeover()
    this.broadcast({ type: 'desktop.human', human: true })
    this.broadcast({ type: 'desktop.lock', desktop: this.desktop.state() })
    return sendJson(res, 200, { ok: true })
  }

  giveBack(res) {
    this.desktop.giveBack()
    this.broadcast({ type: 'desktop.human', human: false })
    this.broadcast({ type: 'desktop.lock', desktop: this.desktop.state() })
    return sendJson(res, 200, { ok: true })
  }

  updateSettings(body, res) {
    const settings = this.store.settings()
    if (Array.isArray(body.confirmationRules)) settings.confirmationRules = asStringArray(body.confirmationRules, 30, 80)
    if (typeof body.requireConfirmation === 'boolean') settings.requireConfirmation = body.requireConfirmation
    this.store.scheduleSave()
    return sendJson(res, 200, { ok: true, settings })
  }
}
