import fs from 'node:fs/promises'
import path from 'node:path'
import { atomicWriteJson, ensureDir, now, readJson, truncate, uid } from './util.js'

const VERSION = 1
const MAX_MESSAGES = 80
const MAX_TEXT = 12000

function emptyState() {
  return { version: VERSION, updatedAt: now(), turns: {}, jobs: {}, approvals: {}, approvalGrants: [], events: [] }
}

function clean(value) {
  return JSON.parse(JSON.stringify(value ?? null))
}

function messagesForCheckpoint(messages) {
  if (!Array.isArray(messages)) return []
  return messages.slice(-MAX_MESSAGES).map((message) => ({
    role: message.role,
    source: message.source ?? undefined,
    toolCallId: message.toolCallId ?? undefined,
    isError: message.isError ?? undefined,
    content: Array.isArray(message.content)
      ? message.content.map((block) => {
          if (block?.type === 'text') return { type: 'text', text: truncate(block.text ?? '', MAX_TEXT) }
          if (block?.type === 'tool-call') return { ...block, arguments: String(block.arguments ?? '').slice(0, 16000) }
          return block
        })
      : message.content
  }))
}

export class DurableRuntime {
  constructor(rootDir, { logger } = {}) {
    this.rootDir = rootDir
    this.file = path.join(rootDir, 'runtime.json')
    this.state = emptyState()
    this.saveTimer = null
    this.saveChain = Promise.resolve()
    this.lastError = null
    this.logger = logger
    this.loaded = false
  }

  async load() {
    if (this.loaded) return this
    await ensureDir(this.rootDir)
    let stored = null
    try {
      stored = await readJson(this.file, null)
    } catch (error) {
      const corrupt = `${this.file}.corrupt-${Date.now()}`
      try { await fs.rename(this.file, corrupt) } catch {}
      this.lastError = `runtime.json inválido; movido para ${corrupt}: ${error instanceof Error ? error.message : String(error)}`
      this.logger?.warn?.(`bots durable: ${this.lastError}`)
    }
    if (stored && typeof stored === 'object') {
      this.state = {
        ...emptyState(),
        ...stored,
        turns: stored.turns ?? {},
        jobs: stored.jobs ?? {},
        approvals: stored.approvals ?? {},
        approvalGrants: Array.isArray(stored.approvalGrants) ? stored.approvalGrants : [],
        events: Array.isArray(stored.events) ? stored.events : []
      }
    }
    this.loaded = true
    return this
  }

  scheduleSave() {
    if (this.saveTimer) return
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null
      void this.flush()
    }, 40)
    this.saveTimer.unref?.()
  }

  async flush() {
    const snapshot = clean(this.state)
    snapshot.updatedAt = now()
    this.saveChain = this.saveChain
      .then(() => atomicWriteJson(this.file, snapshot))
      .catch((error) => {
        this.lastError = error instanceof Error ? error.message : String(error)
        this.logger?.warn?.(`bots durable: falha ao salvar runtime: ${this.lastError}`)
      })
    return this.saveChain
  }

  async close() {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer)
      this.saveTimer = null
    }
    await this.flush()
  }

  prune() {
    const terminal = Object.values(this.state.turns)
      .filter((turn) => ['completed', 'failed', 'cancelled'].includes(turn.status))
      .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
    for (const turn of terminal.slice(500)) delete this.state.turns[turn.id]
    const jobs = Object.values(this.state.jobs)
      .filter((job) => ['completed', 'failed', 'cancelled'].includes(job.status))
      .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
    for (const job of jobs.slice(1000)) delete this.state.jobs[job.id]
  }

  appendEvent(event) {
    const entry = clean({
      id: uid('evt'),
      at: now(),
      type: 'event',
      turnId: null,
      jobId: null,
      approvalId: null,
      data: {},
      ...event
    })
    this.state.events.push(entry)
    if (this.state.events.length > 5000) this.state.events.splice(0, this.state.events.length - 5000)
    this.scheduleSave()
    return entry
  }

  listEvents({ turnId = null, jobId = null, limit = 500 } = {}) {
    let events = this.state.events
    if (turnId) events = events.filter((event) => event.turnId === turnId)
    if (jobId) events = events.filter((event) => event.jobId === jobId)
    return events.slice(-Math.max(1, Math.min(5000, Number(limit) || 500)))
  }

  createTurn({ botId, parentTurnId = null, jobId = null, groupId = null, kind = 'chat', chatKey = null, threadId = null, taskId = null, prompt = '', meta = {} }) {
    const turn = {
      id: uid('turn'),
      botId,
      parentTurnId,
      jobId,
      groupId,
      kind,
      chatKey,
      threadId: threadId || chatKey || (groupId ? `group:${groupId}` : jobId ? `job:${jobId}` : `bot:${botId}`),
      taskId,
      status: 'queued',
      prompt: truncate(prompt, MAX_TEXT),
      step: 0,
      createdAt: now(),
      startedAt: null,
      updatedAt: now(),
      endedAt: null,
      deadlineAt: null,
      cancelReason: null,
      error: null,
      checkpoint: null,
      activity: { phase: 'queued', label: 'Na fila', detail: null, tool: null, updatedAt: now(), heartbeatAt: now() },
      guidance: [],
      meta
    }
    this.state.turns[turn.id] = turn
    this.prune()
    this.scheduleSave()
    return turn
  }

  updateActivity(id, activity = {}) {
    const turn = this.state.turns[id]
    if (!turn) return null
    turn.activity = {
      ...(turn.activity ?? {}),
      ...clean(activity),
      updatedAt: now(),
      heartbeatAt: now()
    }
    turn.updatedAt = now()
    this.scheduleSave()
    return turn
  }

  addGuidance(id, text) {
    const turn = this.state.turns[id]
    if (!turn) return null
    const guidance = { id: uid('guide'), executionId: id, text: truncate(text, 2000), status: 'pending', at: now(), appliedAt: null }
    if (!Array.isArray(turn.guidance)) turn.guidance = []
    turn.guidance.push(guidance)
    turn.updatedAt = now()
    this.scheduleSave()
    return guidance
  }

  takeGuidance(id) {
    const turn = this.state.turns[id]
    if (!turn || !Array.isArray(turn.guidance)) return []
    const list = turn.guidance.filter((item) => item.status !== 'applied')
    if (list.length === 0) return []
    const appliedAt = now()
    for (const item of list) {
      item.status = 'applied'
      item.appliedAt = appliedAt
      item.executionId = item.executionId ?? id
    }
    turn.updatedAt = appliedAt
    this.scheduleSave()
    return list
  }

  activeTurn(botId) {
    const turns = Object.values(this.state.turns).filter((turn) => turn.botId === botId && ['running', 'queued'].includes(turn.status))
    return turns.sort((a, b) => (b.startedAt ?? b.createdAt) - (a.startedAt ?? a.createdAt))[0] ?? null
  }

  getTurn(id) {
    return this.state.turns[id] ?? null
  }

  updateTurn(id, patch = {}) {
    const turn = this.state.turns[id]
    if (!turn) return null
    Object.assign(turn, patch, { updatedAt: now() })
    if (['completed', 'failed', 'cancelled'].includes(turn.status) && !turn.endedAt) turn.endedAt = now()
    this.scheduleSave()
    return turn
  }

  checkpointTurn(id, { messages, step, usage, trace, lastText, phase = 'between_steps', pendingTool = null, previousMessages = null, toolLedger = null }) {
    const turn = this.state.turns[id]
    if (!turn) return null
    turn.step = Math.max(turn.step ?? 0, Number(step) || 0)
    turn.checkpoint = clean({
      phase,
      pendingTool,
      messages: messagesForCheckpoint(messages),
      step: turn.step,
      usage: usage ?? null,
      trace: trace ?? null,
      lastText: truncate(lastText ?? '', MAX_TEXT),
      previousMessages: previousMessages ? messagesForCheckpoint(previousMessages) : undefined,
      toolLedger: toolLedger ? clean(toolLedger) : undefined,
      savedAt: now()
    })
    turn.updatedAt = now()
    this.scheduleSave()
    return turn
  }

  listTurns({ status, botId, limit = 100 } = {}) {
    let turns = Object.values(this.state.turns)
    if (status) turns = turns.filter((turn) => turn.status === status)
    if (botId) turns = turns.filter((turn) => turn.botId === botId)
    return turns.sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0)).slice(0, limit)
  }

  createJob({ fromBotId, fromName, toBotId, toName, parentTurnId = null, text = '', wait = false, autoContinue = false, depth = 1, id = null, taskId = null, rootTaskId = null, expects = [] }) {
    const job = {
      id: id ?? uid('job'),
      fromBotId,
      fromName,
      toBotId,
      toName,
      parentTurnId,
      taskId,
      rootTaskId,
      expects: Array.isArray(expects) ? expects : [],
      text: truncate(text, MAX_TEXT),
      wait: Boolean(wait),
      autoContinue: Boolean(autoContinue),
      depth: Number(depth) || 1,
      continuationStatus: 'pending',
      continuationTurnId: null,
      status: 'queued',
      createdAt: now(),
      startedAt: null,
      updatedAt: now(),
      completedAt: null,
      result: null,
      error: null
    }
    this.state.jobs[job.id] = job
    this.prune()
    this.scheduleSave()
    return job
  }

  getJob(id) {
    return this.state.jobs[id] ?? null
  }

  updateJob(id, patch = {}) {
    const job = this.state.jobs[id]
    if (!job) return null
    Object.assign(job, patch, { updatedAt: now() })
    if (['completed', 'failed', 'cancelled'].includes(job.status) && !job.completedAt) job.completedAt = now()
    this.scheduleSave()
    return job
  }

  listJobs({ status, limit = 100 } = {}) {
    let jobs = Object.values(this.state.jobs)
    if (status) jobs = jobs.filter((job) => job.status === status)
    return jobs.sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0)).slice(0, limit)
  }

  createApproval({ id, botId, groupId, tool, args, reason, turnId = null, toolCallId = null, threadId = null, parentTurnId = null, timeoutMs = 300000 }) {
    const approval = {
      id,
      botId,
      groupId,
      tool,
      args: clean(args),
      reason,
      turnId,
      toolCallId,
      threadId,
      parentTurnId,
      status: 'pending',
      createdAt: now(),
      expiresAt: now() + Math.max(1000, Number(timeoutMs) || 300000),
      resolvedAt: null,
      result: null
    }
    this.state.approvals[id] = approval
    this.scheduleSave()
    return approval
  }

  getApproval(id) {
    return this.state.approvals[id] ?? null
  }

  updateApproval(id, patch = {}) {
    const approval = this.state.approvals[id]
    if (!approval) return null
    Object.assign(approval, patch, { updatedAt: now() })
    this.scheduleSave()
    return approval
  }

  listApprovals({ status, limit = 100 } = {}) {
    let approvals = Object.values(this.state.approvals)
    if (status) approvals = approvals.filter((approval) => approval.status === status)
    return approvals.sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0)).slice(0, limit)
  }

  addApprovalGrant({ threadId, tool, reason, createdBy = 'human', expiresAt = null }) {
    if (!threadId || !tool || !reason) return null
    const existing = this.findApprovalGrant({ threadId, tool, reason })
    if (existing) return existing
    const grant = {
      id: uid('grant'),
      threadId,
      tool,
      reason,
      createdBy,
      createdAt: now(),
      expiresAt: expiresAt ?? (now() + 24 * 60 * 60 * 1000)
    }
    if (!Array.isArray(this.state.approvalGrants)) this.state.approvalGrants = []
    this.state.approvalGrants.push(grant)
    this.state.approvalGrants = this.state.approvalGrants.filter((item) => !item.expiresAt || item.expiresAt > now()).slice(-500)
    this.scheduleSave()
    return grant
  }

  findApprovalGrant({ threadId, tool, reason }) {
    if (!threadId || !tool || !reason) return null
    return (this.state.approvalGrants ?? []).find((grant) => grant.threadId === threadId
      && grant.tool === tool
      && grant.reason === reason
      && (!grant.expiresAt || grant.expiresAt > now())) ?? null
  }

  listApprovalGrants({ threadId = null, limit = 100 } = {}) {
    return (this.state.approvalGrants ?? [])
      .filter((grant) => !threadId || grant.threadId === threadId)
      .filter((grant) => !grant.expiresAt || grant.expiresAt > now())
      .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
      .slice(0, limit)
  }

  revokeApprovalGrant(id) {
    const before = this.state.approvalGrants?.length ?? 0
    this.state.approvalGrants = (this.state.approvalGrants ?? []).filter((grant) => grant.id !== id)
    const removed = this.state.approvalGrants.length !== before
    if (removed) this.scheduleSave()
    return removed
  }

  recoverableTurns() {
    return Object.values(this.state.turns).filter((turn) => {
      if (turn.status === 'queued') return true
      if (!['running', 'interrupted'].includes(turn.status)) return false
      if (!turn.checkpoint) return true
      if (turn.checkpoint.phase === 'between_steps') return true
      if (turn.checkpoint.phase === 'tool_in_flight') return turn.checkpoint.pendingTool?.replaySafe === true
      return false
    })
  }

  markOrphans() {
    for (const turn of Object.values(this.state.turns)) {
      if (turn.status === 'running') {
        turn.status = 'interrupted'
        turn.activity = { ...(turn.activity ?? {}), phase: 'interrupted', label: 'Interrompido', updatedAt: now(), heartbeatAt: now() }
        turn.error = turn.error ?? 'processo interrompido'
        turn.endedAt = turn.endedAt ?? now()
        turn.updatedAt = now()
      }
    }
    for (const turn of Object.values(this.state.turns)) {
      if (turn.status === 'interrupted' && turn.checkpoint?.phase === 'tool_in_flight' && turn.checkpoint.pendingTool?.replaySafe !== true) {
        turn.error = 'checkpoint inseguro (ferramenta com efeito externo); requer revisão antes de retomar'
        turn.updatedAt = now()
      }
    }
    for (const job of Object.values(this.state.jobs)) {
      if (['queued', 'running'].includes(job.status)) {
        job.status = 'interrupted'
        job.error = job.error ?? 'processo interrompido'
        job.completedAt = now()
        job.updatedAt = now()
      }
    }
    this.scheduleSave()
  }
}
