import { now } from './util.js'

const DEFAULTS = {
  enabled: true,
  defaultTokens: 120000,
  defaultModelCalls: 24,
  defaultToolCalls: 60,
  defaultCostUsd: 2,
  defaultActiveMs: 20 * 60 * 1000,
  defaultWaitMs: 20 * 60 * 1000,
  defaultAttempts: 6,
  defaultAgents: 6,
  absoluteTokens: 2000000,
  absoluteModelCalls: 240,
  absoluteToolCalls: 1000,
  absoluteCostUsd: 25,
  absoluteActiveMs: 2 * 60 * 60 * 1000,
  absoluteWaitMs: 2 * 60 * 60 * 1000,
  absoluteAgents: 16,
  maxExtensions: 3,
  extensionFactor: 1.6,
  autoExtendAt: 0.82,
  autoExtendCost: false,
  maxDelegationDepth: 3,
  staleMs: 180000,
  stagnationRepeats: 4,
  stagnationErrors: 4,
  stagnationNoProgress: 8
}

const CATEGORIES = ['tokens', 'modelCalls', 'toolCalls', 'costUsd', 'activeMs', 'waitMs', 'attempts']

export class BudgetPausedError extends Error {
  constructor(message, detail = {}) {
    super(message)
    this.name = 'BudgetPausedError'
    this.code = 'BUDGET_PAUSED'
    this.detail = detail
  }
}

export class StagnationError extends Error {
  constructor(message, detail = {}) {
    super(message)
    this.name = 'StagnationError'
    this.code = 'STAGNATED'
    this.detail = detail
  }
}

function cleanNumber(value, fallback = 0) {
  const number = Number(value)
  return Number.isFinite(number) && number >= 0 ? number : fallback
}

function stripUndefined(value) {
  return Object.fromEntries(Object.entries(value ?? {}).filter(([, item]) => item !== undefined))
}

export class TaskBudgetManager {
  constructor({ runtimeDb, config = {}, logger = null } = {}) {
    this.db = runtimeDb
    this.logger = logger
    this.config = { ...DEFAULTS, ...(config.taskBudget ?? {}) }
    if (config.taskBudget?.absolute) this.config = { ...this.config, ...config.taskBudget.absolute }
    this.config.enabled = config.taskBudget?.enabled !== false
  }

  estimate({ prompt = '', kind = 'direct', expects = [], parent = null } = {}) {
    const text = String(prompt ?? '')
    let factor = 1
    if (text.length > 1200) factor += 0.5
    if (text.length > 4000) factor += 0.75
    if (/\b(?:pesquis|investig|dossi|relat[oó]rio|an[aá]lise|implement|refator|compare|auditor|v[ií]deo|site|projeto)\b/iu.test(text)) factor += 0.35
    if (Array.isArray(expects) && expects.length > 0) factor += 0.5
    if (kind === 'interbot') factor += 0.15
    factor = Math.min(3.5, factor)
    const child = Boolean(parent)
    const base = child ? 0.55 : 1
    const limits = {
      tokens: Math.round(this.config.defaultTokens * factor * base),
      modelCalls: Math.round(this.config.defaultModelCalls * Math.max(1, factor * 0.7) * base),
      toolCalls: Math.round(this.config.defaultToolCalls * Math.max(1, factor * 0.8) * base),
      costUsd: Number((this.config.defaultCostUsd * factor * base).toFixed(4)),
      activeMs: Math.round(this.config.defaultActiveMs * factor * base),
      waitMs: Math.round(this.config.defaultWaitMs * base),
      attempts: this.config.defaultAttempts,
      agents: child ? Math.max(2, Math.round(this.config.defaultAgents * 0.5)) : this.config.defaultAgents
    }
    return { limits, absolute: this.absoluteLimits(), factor, complexity: factor <= 1.2 ? 'baixa' : factor <= 2 ? 'media' : 'alta' }
  }

  absoluteLimits() {
    return {
      tokens: this.config.absoluteTokens,
      modelCalls: this.config.absoluteModelCalls,
      toolCalls: this.config.absoluteToolCalls,
      costUsd: this.config.absoluteCostUsd,
      activeMs: this.config.absoluteActiveMs,
      waitMs: this.config.absoluteWaitMs,
      agents: this.config.absoluteAgents
    }
  }

  emptyUsage() {
    return { tokens: 0, inputTokens: 0, outputTokens: 0, modelCalls: 0, toolCalls: 0, commCalls: 0, costUsd: 0, activeMs: 0, waitMs: 0, attempts: 0, agents: 0 }
  }

  ensureRoot({ taskId, botId = null, jobId = null, threadId = null, objective = '', expects = [] }) {
    if (!this.config.enabled) return null
    const existing = this.db.getTaskBudget(taskId)
    if (existing) return this.get(taskId)
    const estimate = this.estimate({ prompt: objective, kind: 'direct', expects })
    const budget = { ...estimate.limits, absolute: estimate.absolute, extensions: 0, estimatedComplexity: estimate.complexity }
    return this.db.upsertTaskBudget({
      taskId,
      rootTaskId: taskId,
      parentTaskId: null,
      botId,
      jobId,
      threadId,
      objective,
      status: 'queued',
      budget,
      usage: this.emptyUsage(),
      progress: { units: 0, artifacts: 0, hashes: [], errors: 0, toolSignatures: [], lastHash: null, lastAt: now(), recovered: 0 },
      data: { objective, expects: Array.isArray(expects) ? expects : [], depth: 0, allowDelegation: true, agents: botId ? [botId] : [], plan: [], pending: [] }
    })
  }

  ensureChild({ taskId, parentTaskId, botId = null, jobId = null, threadId = null, objective = '', expects = [] }) {
    if (!this.config.enabled) return null
    const existing = this.db.getTaskBudget(taskId)
    if (existing) return this.get(taskId)
    const parent = this.db.getTaskBudget(parentTaskId)
    if (!parent) return this.ensureRoot({ taskId, botId, jobId, threadId, objective, expects })
    const estimate = this.estimate({ prompt: objective, kind: 'interbot', expects, parent })
    const root = this.db.getTaskBudget(parent.rootTaskId) ?? parent
    const budget = { ...estimate.limits, absolute: root.budget.absolute ?? this.absoluteLimits(), extensions: 0, estimatedComplexity: estimate.complexity }
    const child = this.db.upsertTaskBudget({
      taskId,
      rootTaskId: parent.rootTaskId,
      parentTaskId,
      botId,
      jobId,
      threadId,
      objective,
      status: 'queued',
      budget,
      usage: this.emptyUsage(),
      progress: { units: 0, artifacts: 0, hashes: [], errors: 0, toolSignatures: [], lastHash: null, lastAt: now(), recovered: 0 },
      data: { objective, expects: Array.isArray(expects) ? expects : [], depth: Number(parent.data?.depth ?? 0) + 1, allowDelegation: true, agents: botId ? [botId] : [], plan: [], pending: [] }
    })
    this.registerAgent(parentTaskId, botId)
    return this.get(child.taskId)
  }

  ensureTask({ taskId, parentTaskId = null, botId = null, jobId = null, threadId = null, objective = '', expects = [] }) {
    if (!this.config.enabled) return null
    return this.db.getTaskBudget(taskId)
      ?? (parentTaskId
        ? this.ensureChild({ taskId, parentTaskId, botId, jobId, threadId, objective, expects })
        : this.ensureRoot({ taskId, botId, jobId, threadId, objective, expects }))
  }

  get(taskId) {
    const row = this.db.getTaskBudget(taskId)
    if (!row) return null
    const root = row.rootTaskId === row.taskId ? row : this.db.getTaskBudget(row.rootTaskId)
    return { ...row, root, role: this.roleFor(row, root) }
  }

  roleFor(row, root) {
    if (!row || !root) return 'worker'
    const children = this.db.listTaskBudgets({ rootTaskId: root.taskId, limit: 2000 })
      .some((item) => item.parentTaskId === row.taskId)
    const agents = Array.isArray(root.data?.agents) ? root.data.agents : []
    return children || (row.taskId === root.taskId && agents.length > 1) ? 'coordinator' : 'worker'
  }

  _limits(root, node) {
    const rootLimit = root?.budget ?? {}
    const nodeLimit = node?.budget ?? {}
    return Object.fromEntries(CATEGORIES.map((key) => [key, Math.min(
      cleanNumber(rootLimit[key], Infinity),
      cleanNumber(nodeLimit[key], Infinity)
    )]))
  }

  _absolute(root) {
    return root?.budget?.absolute ?? this.absoluteLimits()
  }

  check(taskId, delta = {}) {
    if (!this.config.enabled) return { allowed: true }
    const node = this.db.getTaskBudget(taskId)
    if (!node) return { allowed: false, reason: 'task_budget_ausente', taskId }
    const root = node.rootTaskId === taskId ? node : this.db.getTaskBudget(node.rootTaskId)
    const limits = this._limits(root, node)
    const absolute = this._absolute(root)
    const rootUsage = root.usage ?? {}
    const nodeUsage = node.usage ?? {}
    for (const key of CATEGORIES) {
      const increment = cleanNumber(delta[key], 0)
      if (increment <= 0) continue
      if ((rootUsage[key] ?? 0) + increment > limits[key]) {
        return { allowed: false, reason: `limite de ${key}`, key, taskId, rootTaskId: root.taskId, limits, usage: rootUsage, remaining: this.remaining(root, node) }
      }
      if ((rootUsage[key] ?? 0) + increment > absolute[key]) {
        return { allowed: false, reason: `limite absoluto de ${key}`, key, taskId, rootTaskId: root.taskId, limits, usage: rootUsage, remaining: this.remaining(root, node) }
      }
      if ((nodeUsage[key] ?? 0) + increment > limits[key]) {
        return { allowed: false, reason: `limite da subtarefa de ${key}`, key, taskId, rootTaskId: root.taskId, limits, usage: rootUsage, remaining: this.remaining(root, node) }
      }
    }
    return { allowed: true, taskId, rootTaskId: root.taskId, limits, usage: rootUsage, remaining: this.remaining(root, node) }
  }

  consume(taskId, delta = {}, { allowOver = false } = {}) {
    if (!this.config.enabled) return { allowed: true }
    const node = this.db.getTaskBudget(taskId)
    if (!node) return { allowed: false, reason: 'task_budget_ausente', taskId }
    const root = node.rootTaskId === taskId ? node : this.db.getTaskBudget(node.rootTaskId)
    const checked = this.check(taskId, delta)
    if (!checked.allowed && !allowOver) return checked
    const rootUsage = { ...(root.usage ?? {}) }
    const nodeUsage = { ...(node.usage ?? {}) }
    for (const key of CATEGORIES) {
      const increment = cleanNumber(delta[key], 0)
      if (increment <= 0) continue
      rootUsage[key] = (rootUsage[key] ?? 0) + increment
      nodeUsage[key] = (nodeUsage[key] ?? 0) + increment
    }
    if (delta.commCalls) {
      rootUsage.commCalls = (rootUsage.commCalls ?? 0) + cleanNumber(delta.commCalls)
      nodeUsage.commCalls = (nodeUsage.commCalls ?? 0) + cleanNumber(delta.commCalls)
    }
    for (const key of ['inputTokens', 'outputTokens']) {
      const increment = cleanNumber(delta[key], 0)
      if (increment <= 0) continue
      rootUsage[key] = (rootUsage[key] ?? 0) + increment
      nodeUsage[key] = (nodeUsage[key] ?? 0) + increment
    }
    this.db.upsertTaskBudget({ ...root, taskId: root.taskId, usage: rootUsage })
    this.db.upsertTaskBudget({ ...node, taskId: node.taskId, usage: nodeUsage })
    const over = CATEGORIES.some((key) => (rootUsage[key] ?? 0) > (this._absolute(root)[key] ?? Infinity)
      || (rootUsage[key] ?? 0) > (this._limits(root, node)[key] ?? Infinity))
    return { allowed: !over, over, taskId, rootTaskId: root.taskId, limits: this._limits(root, node), usage: rootUsage, remaining: this.remaining(this.db.getTaskBudget(root.taskId), this.db.getTaskBudget(node.taskId)) }
  }

  remaining(root, node) {
    const limits = this._limits(root, node)
    return Object.fromEntries(CATEGORIES.map((key) => [key, Math.max(0, cleanNumber(limits[key], Infinity) - cleanNumber(root?.usage?.[key], 0))]))
  }

  recordModel(taskId, { inputTokens = 0, outputTokens = 0, durationMs = 0, costUsd = null } = {}) {
    const tokens = Number(inputTokens) + Number(outputTokens)
    const cost = costUsd !== null ? Number(costUsd) : tokens * cleanNumber(this.config.costPerMillionTokens, 0) / 1000000
    return this.consume(taskId, { tokens, inputTokens, outputTokens, modelCalls: 1, activeMs: Math.max(0, Number(durationMs) || 0), costUsd: cost }, { allowOver: true })
  }

  recordTool(taskId, { count = 1, durationMs = 0, communication = false } = {}) {
    return this.consume(taskId, communication ? { commCalls: 1 } : { toolCalls: count, activeMs: Math.max(0, Number(durationMs) || 0) })
  }

  recordWait(taskId, durationMs = 0) {
    return this.consume(taskId, { waitMs: Math.max(0, Number(durationMs) || 0) }, { allowOver: true })
  }

  recordAttempt(taskId) {
    return this.consume(taskId, { attempts: 1 }, { allowOver: true })
  }

  registerAgent(taskId, botId) {
    if (!botId) return true
    const node = this.db.getTaskBudget(taskId)
    if (!node) return false
    const root = node.rootTaskId === taskId ? node : this.db.getTaskBudget(node.rootTaskId)
    if (!root) return false
    const data = { ...(root.data ?? {}) }
    const agents = Array.isArray(data.agents) ? data.agents : []
    if (agents.includes(botId)) return true
    const maxAgents = Math.min(cleanNumber(root.budget?.agents, this.config.defaultAgents), this.config.absoluteAgents)
    if (agents.length >= maxAgents) return false
    data.agents = [...agents, botId]
    this.db.upsertTaskBudget({ ...root, usage: { ...(root.usage ?? {}), agents: data.agents.length }, data })
    return true
  }

  canDelegate(taskId) {
    if (!this.config.enabled || this.config.dynamicDelegation === false) return false
    const node = this.db.getTaskBudget(taskId)
    if (!node) return false
    const root = node.rootTaskId === taskId ? node : this.db.getTaskBudget(node.rootTaskId)
    if (!root) return false
    const depth = Number(node.data?.depth ?? 0)
    const agents = Array.isArray(root.data?.agents) ? root.data.agents : []
    return node.data?.allowDelegation !== false
      && depth < this.config.maxDelegationDepth
      && agents.length < Math.min(cleanNumber(root.budget?.agents, this.config.defaultAgents), this.config.absoluteAgents)
  }

  settle(taskId, { fromChild = false } = {}) {
    const node = this.db.getTaskBudget(taskId)
    if (!node) return null
    if (fromChild && node.status !== 'waiting') return this.get(taskId)
    const children = this.db.listTaskBudgets({ rootTaskId: node.rootTaskId, limit: 2000 })
      .filter((item) => item.parentTaskId === node.taskId)
    const active = children.some((item) => ['queued', 'running', 'waiting', 'partial'].includes(item.status))
    if (active) {
      if (node.status !== 'waiting') return this.status(taskId, 'waiting')
      return this.get(taskId)
    }
    const failed = children.some((item) => ['failed', 'cancelled'].includes(item.status))
    if (failed && (node.status === 'waiting' || node.status === 'running' || node.status === 'queued')) return this.status(taskId, 'partial')
    if (node.status === 'waiting' || node.status === 'running' || node.status === 'queued') return this.status(taskId, 'completed')
    return this.get(taskId)
  }

  status(taskId, status, patch = {}) {
    const node = this.db.getTaskBudget(taskId)
    if (!node) return null
    const root = node.rootTaskId === taskId ? node : this.db.getTaskBudget(node.rootTaskId)
    const nextRoot = status === 'running' && root.status === 'queued' ? { ...root, status: 'running' } : root
    if (nextRoot !== root) this.db.upsertTaskBudget({ ...nextRoot, status: 'running' })
    this.db.upsertTaskBudget({ ...node, status })
    if (patch.data) this.updateData(taskId, patch.data)
    if (['completed', 'failed', 'cancelled', 'partial', 'waiting'].includes(status)) {
      this.db.appendTaskBudgetEvent(taskId, node.rootTaskId, `task.${status}`, { status, ...patch })
    }
    return this.get(taskId)
  }

  cancelTree(taskId, reason = 'cancelado') {
    const node = this.db.getTaskBudget(taskId)
    if (!node) return 0
    const rootId = node.rootTaskId
    const all = this.db.listTaskBudgets({ rootTaskId: rootId, limit: 2000 })
    const ids = new Set([taskId])
    let changed = true
    while (changed) {
      changed = false
      for (const item of all) {
        if (ids.has(item.taskId)) continue
        if (item.parentTaskId && ids.has(item.parentTaskId)) { ids.add(item.taskId); changed = true }
      }
    }
    let count = 0
    for (const item of all) {
      if (!ids.has(item.taskId)) continue
      this.db.upsertTaskBudget({ ...item, status: 'cancelled', data: { ...(item.data ?? {}), cancelReason: reason } })
      this.db.appendTaskBudgetEvent(item.taskId, item.rootTaskId, 'task.cancelled', { reason })
      count += 1
    }
    return count
  }

  updateData(taskId, patch = {}) {
    const node = this.db.getTaskBudget(taskId)
    if (!node) return null
    return this.db.upsertTaskBudget({ ...node, data: { ...(node.data ?? {}), ...patch } })
  }

  pause(taskId, reason, { state = 'partial', nextAction = null } = {}) {
    const node = this.db.getTaskBudget(taskId)
    if (!node) return null
    this.db.appendTaskBudgetEvent(taskId, node.rootTaskId, 'budget.paused', { reason, state, usage: node.usage, limits: node.budget })
    this.updateData(taskId, { pauseReason: reason, nextAction })
    return this.status(taskId, state)
  }

  resume(taskId) {
    const node = this.db.getTaskBudget(taskId)
    if (!node) return null
    this.db.appendTaskBudgetEvent(taskId, node.rootTaskId, 'budget.resumed', { usage: node.usage })
    return this.status(taskId, 'running')
  }

  maybeExtend(taskId, { progress = true, reason = 'consumo alto com progresso' } = {}) {
    const node = this.db.getTaskBudget(taskId)
    if (!node) return null
    const root = node.rootTaskId === taskId ? node : this.db.getTaskBudget(node.rootTaskId)
    if (!root) return null
    const extensions = Number(root.budget?.extensions) || 0
    if (extensions >= this.config.maxExtensions) return null
    const ratio = Math.max(...CATEGORIES.map((key) => {
      const rootLimit = cleanNumber(root.budget?.[key], Infinity)
      const nodeLimit = cleanNumber(node.budget?.[key], Infinity)
      const rootRatio = rootLimit > 0 ? cleanNumber(root.usage?.[key], 0) / rootLimit : 0
      const nodeRatio = nodeLimit > 0 ? cleanNumber(node.usage?.[key], 0) / nodeLimit : 0
      return Math.max(rootRatio, nodeRatio)
    }))
    if (ratio < this.config.autoExtendAt || !progress) return null
    const costLimit = cleanNumber(root.budget?.costUsd, 0)
    const costRatio = costLimit > 0 ? cleanNumber(root.usage?.costUsd, 0) / costLimit : 0
    if (costRatio >= 0.95 && this.config.autoExtendCost !== true) return null
    const budget = { ...(root.budget ?? {}) }
    const absolute = budget.absolute ?? this.absoluteLimits()
    for (const key of ['tokens', 'modelCalls', 'toolCalls', 'costUsd', 'activeMs', 'waitMs']) {
      const current = cleanNumber(budget[key], this.config[`default${key[0].toUpperCase()}${key.slice(1)}`] ?? 1)
      budget[key] = Math.min(absolute[key] ?? Infinity, Math.max(current + 1, Math.ceil(current * this.config.extensionFactor)))
    }
    budget.extensions = extensions + 1
    budget.lastExtendedAt = now()
    this.db.upsertTaskBudget({ ...root, budget, status: 'running' })
    if (node.taskId !== root.taskId) {
      const nodeBudget = { ...(node.budget ?? {}) }
      for (const key of ['tokens', 'modelCalls', 'toolCalls', 'costUsd', 'activeMs', 'waitMs']) {
        const current = cleanNumber(nodeBudget[key], 1)
        nodeBudget[key] = Math.min(absolute[key] ?? Infinity, Math.max(current + 1, Math.ceil(current * this.config.extensionFactor)))
      }
      this.db.upsertTaskBudget({ ...node, budget: nodeBudget, status: 'running' })
    }
    this.db.appendTaskBudgetEvent(root.taskId, root.taskId, 'budget.extended', { reason, extensions: budget.extensions, budget, nodeTaskId: node.taskId })
    return this.get(taskId)
  }

  grant(taskId, grants = {}, { authorized = true, reason = 'decisão humana' } = {}) {
    if (!authorized) return null
    const node = this.db.getTaskBudget(taskId)
    if (!node) return null
    const root = node.rootTaskId === taskId ? node : this.db.getTaskBudget(node.rootTaskId)
    const budget = { ...(root.budget ?? {}) }
    const absolute = budget.absolute ?? this.absoluteLimits()
    for (const key of ['tokens', 'modelCalls', 'toolCalls', 'costUsd', 'activeMs', 'waitMs', 'agents']) {
      const value = Number(grants[key])
      if (Number.isFinite(value) && value > 0) budget[key] = Math.min(absolute[key] ?? value, Math.max(cleanNumber(budget[key], 0), value))
    }
    this.db.upsertTaskBudget({ ...root, budget, status: 'running' })
    if (node.taskId !== root.taskId) {
      const nodeBudget = { ...(node.budget ?? {}) }
      for (const key of ['tokens', 'modelCalls', 'toolCalls', 'costUsd', 'activeMs', 'waitMs', 'agents']) {
        if (budget[key] !== undefined) nodeBudget[key] = Math.max(cleanNumber(nodeBudget[key], 0), cleanNumber(budget[key], 0))
      }
      this.db.upsertTaskBudget({ ...node, budget: nodeBudget, status: 'running' })
    }
    this.db.appendTaskBudgetEvent(root.taskId, root.taskId, 'budget.granted', { reason, grants, budget, nodeTaskId: node.taskId })
    return this.get(taskId)
  }

  observeTool(taskId, { signature = '', resultHash = '', isError = false, artifact = false, durationMs = 0 } = {}) {
    const node = this.db.getTaskBudget(taskId)
    if (!node) return { stagnant: false }
    const progress = { ...(node.progress ?? {}) }
    const hashes = Array.isArray(progress.hashes) ? progress.hashes.slice(-40) : []
    const signatures = Array.isArray(progress.toolSignatures) ? progress.toolSignatures.slice(-40) : []
    const newHash = resultHash && !hashes.includes(resultHash)
    if (artifact) {
      progress.artifacts = (progress.artifacts ?? 0) + 1
      progress.idleCalls = 0
    }
    if (newHash) {
      hashes.push(resultHash)
      progress.units = (progress.units ?? 0) + 1
      progress.lastHash = resultHash
      progress.idleCalls = 0
    } else if (!artifact) {
      progress.idleCalls = (progress.idleCalls ?? 0) + 1
    }
    signatures.push(signature)
    if (isError) progress.errors = (progress.errors ?? 0) + 1
    progress.lastAt = now()
    progress.hashes = hashes.slice(-40)
    progress.toolSignatures = signatures.slice(-40)
    const repeated = signature ? signatures.filter((item) => item === signature).length : 0
    const repeatedErrors = isError ? signatures.filter((item) => item === signature).length : 0
    const stagnant = repeated >= this.config.stagnationRepeats
      || repeatedErrors >= this.config.stagnationErrors
      || (progress.idleCalls ?? 0) >= this.config.stagnationNoProgress
    progress.stagnant = stagnant
    this.db.upsertTaskBudget({ ...node, progress })
    return { stagnant, repeated, useful: Boolean(newHash || artifact), reason: stagnant ? 'repetição improdutiva de ferramenta/erro' : null, progress }
  }

  markRecovery(taskId, reason = 'estagnação') {
    const node = this.db.getTaskBudget(taskId)
    if (!node) return false
    const progress = { ...(node.progress ?? {}) }
    progress.recovered = (progress.recovered ?? 0) + 1
    progress.stagnant = false
    progress.toolSignatures = []
    this.db.upsertTaskBudget({ ...node, progress })
    this.db.appendTaskBudgetEvent(node.taskId, node.rootTaskId, 'budget.recovery', { reason, recovered: progress.recovered })
    return true
  }

  snapshot(taskId) {
    const node = this.get(taskId)
    if (!node) return null
    const root = node.root
    const children = this.db.listTaskBudgets({ rootTaskId: node.rootTaskId, limit: 2000 })
      .filter((item) => item.parentTaskId === node.taskId)
      .map((item) => ({ taskId: item.taskId, botId: item.botId, jobId: item.jobId, status: item.status, objective: item.objective }))
    return {
      taskId: node.taskId,
      rootTaskId: node.rootTaskId,
      parentTaskId: node.parentTaskId,
      botId: node.botId,
      jobId: node.jobId,
      threadId: node.threadId,
      objective: node.objective,
      status: node.status,
      role: children.length > 0 ? 'coordinator' : 'worker',
      children,
      budget: node.budget,
      usage: node.usage,
      remaining: this.remaining(root, node),
      progress: node.progress,
      data: node.data,
      createdAt: node.createdAt,
      updatedAt: node.updatedAt
    }
  }

  tree(rootTaskId = null, { limit = 200 } = {}) {
    const nodes = this.db.listTaskBudgets({ rootTaskId, limit })
    return nodes.map((node) => this.snapshot(node.taskId)).filter(Boolean)
  }

  summary(rootTaskId = null) {
    const nodes = this.db.listTaskBudgets({ rootTaskId, limit: 2000 })
    return {
      tasks: nodes.length,
      running: nodes.filter((node) => node.status === 'running').length,
      waiting: nodes.filter((node) => node.status === 'waiting').length,
      partial: nodes.filter((node) => node.status === 'partial').length,
      completed: nodes.filter((node) => node.status === 'completed').length,
      failed: nodes.filter((node) => ['failed', 'cancelled'].includes(node.status)).length
    }
  }
}
