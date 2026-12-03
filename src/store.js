import fs from 'node:fs/promises'
import path from 'node:path'
import { atomicWriteJson, clamp, colorFor, ensureDir, initialsOf, now, readJson, toInt, uid } from './util.js'

const STATE_VERSION = 1

function defaultState() {
  return {
    version: STATE_VERSION,
    createdAt: now(),
    bots: {},
    groups: {},
    messages: {},
    memories: {},
    audit: [],
    actions: [],
    routines: {},
    interbot: [],
    uploads: {},
    mcp: { enabled: false, clients: [], conversations: {} },
    settings: {
      maxAudit: 4000,
      maxActions: 4000,
      maxMessagesPerChat: 800,
      confirmationRules: ['sudo', 'rm_force', 'system_config', 'outbound_message', 'package_install'],
      requireConfirmation: true,
      humanTakeover: false
    }
  }
}

export function chatKeyForGroup(groupId) {
  return `g:${groupId}`
}

export function chatKeyForBot(botId) {
  return `d:${botId}`
}

export function defaultBot(partial = {}) {
  const id = partial.id ?? uid('bot')
  const name = partial.name ?? 'Novo bot'
  return {
    id,
    name,
    description: partial.description ?? '',
    personality: partial.personality ?? 'Você é um bot autônomo, direto, curioso e prestativo. Fale em português do Brasil.',
    avatar: partial.avatar ?? { kind: 'initials', color: colorFor(id), initials: initialsOf(name) },
    model: {
      provider: partial.model?.provider ?? 'deepseek-official',
      model: partial.model?.model ?? 'deepseek-flash',
      reasoningEffort: partial.model?.reasoningEffort ?? 'low'
    },
    disabledTools: Array.isArray(partial.disabledTools) ? partial.disabledTools : ['ask_user_question', 'exit_plan_mode'],
    computerUse: partial.computerUse !== false,
    autonomy: partial.autonomy === 'proactive' ? 'proactive' : 'on_call',
    autoLearn: partial.autoLearn === true,
    permissionLevel: ['read', 'write', 'root'].includes(partial.permissionLevel) ? partial.permissionLevel : 'write',
    turnTimeoutMs: toInt(partial.turnTimeoutMs, 600000, 10000, 1800000),
    limits: {
      // 0 = ilimitado; valores positivos continuam limitados.
      maxSteps: toInt(partial.limits?.maxSteps, 24, 0, 200),
      maxTokensHour: toInt(partial.limits?.maxTokensHour, 250000, 0, 100000000),
      maxTokensDay: toInt(partial.limits?.maxTokensDay, 1000000, 0, 1000000000)
    },
    paused: Boolean(partial.paused),
    canManage: partial.canManage === true,
    accessMode: partial.accessMode === 'full' ? 'full' : 'confirm',
    createdBy: partial.createdBy ?? null,
    sessionId: partial.sessionId ?? null,
    createdAt: partial.createdAt ?? now(),
    updatedAt: partial.updatedAt ?? now(),
    lastActivityAt: partial.lastActivityAt ?? null,
    currentTask: partial.currentTask ?? ''
  }
}

export function defaultGroup(partial = {}) {
  const id = partial.id ?? uid('grp')
  const name = partial.name ?? 'Novo grupo'
  return {
    id,
    name,
    topic: partial.topic ?? '',
    avatar: partial.avatar ?? { kind: 'initials', color: colorFor(id), initials: initialsOf(name) },
    memberBotIds: Array.isArray(partial.memberBotIds) ? partial.memberBotIds : [],
    mode: partial.mode === 'free' ? 'free' : 'mention',
    speedMs: toInt(partial.speedMs, 1800, 300, 30000),
    maxBotMessages: toInt(partial.maxBotMessages, 6, 1, 40),
    maxTokens: toInt(partial.maxTokens, 120000, 1000, 100000000),
    paused: Boolean(partial.paused),
    createdAt: partial.createdAt ?? now(),
    updatedAt: partial.updatedAt ?? now(),
    lastMessageAt: partial.lastMessageAt ?? null
  }
}

export function defaultRoutine(partial = {}) {
  const id = partial.id ?? uid('rtn')
  const type = ['daily', 'weekly', 'every', 'at'].includes(partial.type) ? partial.type : 'daily'
  return {
    id,
    botId: partial.botId ?? null,
    name: partial.name ?? 'Nova rotina',
    prompt: partial.prompt ?? '',
    type,
    time: /^\d{2}:\d{2}$/u.test(partial.time ?? '') ? partial.time : '09:00',
    weekdays: Array.isArray(partial.weekdays) ? partial.weekdays.map(Number).filter((d) => d >= 1 && d <= 7) : [1, 2, 3, 4, 5],
    everySeconds: toInt(partial.everySeconds, 3600, 60, 31536000),
    timeZone: partial.timeZone || 'America/Bahia',
    at: partial.at ?? null,
    enabled: partial.enabled !== false,
    nextRunAt: partial.nextRunAt ?? null,
    lastRunAt: partial.lastRunAt ?? null,
    lastResult: partial.lastResult ?? '',
    createdAt: partial.createdAt ?? now(),
    updatedAt: partial.updatedAt ?? now()
  }
}

export function defaultMessage(partial = {}) {
  return {
    id: partial.id ?? uid('msg'),
    chatKey: partial.chatKey,
    groupId: partial.groupId ?? null,
    botId: partial.botId ?? null,
    author: {
      type: partial.author?.type ?? 'system',
      id: partial.author?.id ?? 'system',
      name: partial.author?.name ?? 'Sistema'
    },
    text: String(partial.text ?? ''),
    replyTo: partial.replyTo ?? null,
    mentions: Array.isArray(partial.mentions) ? partial.mentions : [],
    attachments: Array.isArray(partial.attachments) ? partial.attachments : [],
    createdAt: partial.createdAt ?? now(),
    meta: partial.meta ?? {}
  }
}

export class BotsStore {
  constructor(rootDir) {
    this.rootDir = rootDir
    this.stateFile = path.join(rootDir, 'state.json')
    this.artifactDir = path.join(rootDir, 'artifacts')
    this.workspaceDir = path.join(rootDir, 'workspaces')
    this.state = defaultState()
    this.saveTimer = null
    this.saveChain = Promise.resolve()
    this.loaded = false
  }

  async load() {
    if (this.loaded) return
    await ensureDir(this.rootDir)
    await ensureDir(this.artifactDir)
    await ensureDir(this.workspaceDir)
    const stored = await readJson(this.stateFile, null)
    if (stored && typeof stored === 'object') {
      this.state = {
        ...defaultState(),
        ...stored,
        bots: stored.bots ?? {},
        groups: stored.groups ?? {},
        messages: stored.messages ?? {},
        memories: stored.memories ?? {},
        audit: Array.isArray(stored.audit) ? stored.audit : [],
        actions: Array.isArray(stored.actions) ? stored.actions : [],
        routines: stored.routines ?? {},
        interbot: Array.isArray(stored.interbot) ? stored.interbot : [],
        uploads: stored.uploads ?? {},
        mcp: stored.mcp ?? { enabled: false, clients: [], conversations: {} },
        settings: { ...defaultState().settings, ...(stored.settings ?? {}) }
      }
    }
    this.loaded = true
  }

  scheduleSave() {
    if (this.saveTimer) return
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null
      this.flush().catch(() => {})
    }, 180)
    this.saveTimer.unref?.()
  }

  async flush() {
    const snapshot = JSON.parse(JSON.stringify(this.state))
    this.saveChain = this.saveChain.then(() => atomicWriteJson(this.stateFile, snapshot)).catch(() => {})
    return this.saveChain
  }

  async close() {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer)
      this.saveTimer = null
    }
    await this.flush()
  }

  settings() {
    return this.state.settings
  }

  listBots() {
    return Object.values(this.state.bots).sort((a, b) => a.createdAt - b.createdAt)
  }

  getBot(id) {
    return this.state.bots[id]
  }

  upsertBot(bot) {
    bot.updatedAt = now()
    this.state.bots[bot.id] = bot
    this.scheduleSave()
    return bot
  }

  deleteBot(id) {
    const bot = this.state.bots[id]
    if (!bot) return false
    delete this.state.bots[id]
    delete this.state.memories[id]
    delete this.state.messages[chatKeyForBot(id)]
    for (const routine of Object.values(this.state.routines)) {
      if (routine.botId === id) delete this.state.routines[routine.id]
    }
    for (const group of Object.values(this.state.groups)) {
      group.memberBotIds = group.memberBotIds.filter((member) => member !== id)
    }
    this.scheduleSave()
    return true
  }

  listGroups() {
    return Object.values(this.state.groups).sort((a, b) => a.createdAt - b.createdAt)
  }

  getGroup(id) {
    return this.state.groups[id]
  }

  upsertGroup(group) {
    group.updatedAt = now()
    this.state.groups[group.id] = group
    this.scheduleSave()
    return group
  }

  deleteGroup(id) {
    if (!this.state.groups[id]) return false
    delete this.state.groups[id]
    delete this.state.messages[chatKeyForGroup(id)]
    this.scheduleSave()
    return true
  }

  getMessages(chatKey, limit = 120) {
    const list = this.state.messages[chatKey] ?? []
    return limit > 0 ? list.slice(-limit) : list.slice()
  }

  addMessage(message) {
    const key = message.chatKey
    if (!this.state.messages[key]) this.state.messages[key] = []
    this.state.messages[key].push(message)
    const cap = this.state.settings.maxMessagesPerChat ?? 800
    if (this.state.messages[key].length > cap) {
      this.state.messages[key] = this.state.messages[key].slice(-cap)
    }
    if (message.groupId) {
      const group = this.state.groups[message.groupId]
      if (group) group.lastMessageAt = message.createdAt
    }
    const bot = message.botId ? this.state.bots[message.botId] : null
    if (bot) bot.lastActivityAt = message.createdAt
    this.scheduleSave()
    return message
  }

  getMemories(botId, options = null) {
    const { threadId = null, taskId = null } = options ?? {}
    const list = this.state.memories[botId] ?? []
    if (!threadId && !taskId) return list
    return list.filter((memory) => {
      const meta = memory.meta ?? {}
      const scope = meta.scope ?? 'global'
      if (scope === 'global') return true
      if (scope === 'thread') return Boolean(threadId) && meta.threadId === threadId
      if (scope === 'task') return Boolean(taskId) && meta.taskId === taskId
      return false
    })
  }

  addMemory(botId, text, source = 'auto', meta = {}) {
    const memory = { id: uid('mem'), botId, text: String(text).slice(0, 4000), source, meta, createdAt: now(), lastSeen: now(), hits: 1 }
    if (!this.state.memories[botId]) this.state.memories[botId] = []
    this.state.memories[botId].push(memory)
    if (this.state.memories[botId].length > 200) this.state.memories[botId] = this.state.memories[botId].slice(-200)
    this.scheduleSave()
    return memory
  }

  touchMemory(botId, id, patch = {}) {
    const memory = (this.state.memories[botId] ?? []).find((item) => item.id === id)
    if (!memory) return null
    Object.assign(memory, patch, { lastSeen: now(), hits: (Number(memory.hits) || 1) + 1 })
    this.scheduleSave()
    return memory
  }

  deleteMemory(botId, id) {
    const list = this.state.memories[botId]
    if (!list) return false
    const next = list.filter((item) => item.id !== id)
    if (next.length === list.length) return false
    this.state.memories[botId] = next
    this.scheduleSave()
    return true
  }

  addAudit(entry) {
    const record = { id: uid('aud'), at: now(), ...entry }
    this.state.audit.push(record)
    if (this.state.audit.length > (this.state.settings.maxAudit ?? 4000)) {
      this.state.audit = this.state.audit.slice(-(this.state.settings.maxAudit ?? 4000))
    }
    this.scheduleSave()
    return record
  }

  addAction(entry) {
    const record = { id: uid('act'), at: now(), ...entry }
    this.state.actions.push(record)
    if (this.state.actions.length > (this.state.settings.maxActions ?? 4000)) {
      this.state.actions = this.state.actions.slice(-(this.state.settings.maxActions ?? 4000))
    }
    this.scheduleSave()
    return record
  }

  listRoutines(botId = null) {
    const list = Object.values(this.state.routines).sort((a, b) => a.createdAt - b.createdAt)
    return botId ? list.filter((routine) => routine.botId === botId) : list
  }

  getRoutine(id) {
    return this.state.routines[id]
  }

  upsertRoutine(routine) {
    routine.updatedAt = now()
    this.state.routines[routine.id] = routine
    this.scheduleSave()
    return routine
  }

  deleteRoutine(id) {
    if (!this.state.routines[id]) return false
    delete this.state.routines[id]
    this.scheduleSave()
    return true
  }

  listInterbot(limit = 200) {
    const list = this.state.interbot ?? []
    return limit > 0 ? list.slice(-limit) : list.slice()
  }

  addInterbot(message) {
    const record = { id: uid('ib'), createdAt: now(), ...message }
    if (!Array.isArray(this.state.interbot)) this.state.interbot = []
    this.state.interbot.push(record)
    if (this.state.interbot.length > 2000) this.state.interbot = this.state.interbot.slice(-2000)
    this.scheduleSave()
    return record
  }

  async saveUpload(buffer, name, mediaType) {
    const dir = path.join(this.rootDir, 'uploads')
    await ensureDir(dir)
    const id = uid('up')
    const ext = path.extname(String(name ?? '')).slice(0, 16).replace(/[^.a-zA-Z0-9]/gu, '')
    const file = `${id}${ext}`
    await fs.writeFile(path.join(dir, file), buffer, { mode: 0o600 })
    const meta = {
      id,
      name: String(name || 'arquivo').slice(0, 200),
      mediaType: String(mediaType || 'application/octet-stream').slice(0, 120),
      size: buffer.length,
      file: path.join(dir, file),
      createdAt: now()
    }
    this.state.uploads[id] = meta
    this.scheduleSave()
    return meta
  }

  getUpload(id) {
    return this.state.uploads?.[id] ?? null
  }

  publicUpload(meta) {
    if (!meta) return null
    return {
      kind: String(meta.mediaType || '').startsWith('image/') ? 'image' : 'file',
      id: meta.id,
      name: meta.name,
      mediaType: meta.mediaType,
      size: meta.size,
      url: `/bots-api/uploads/${meta.id}`
    }
  }

  artifactPath(id) {
    return path.join(this.artifactDir, id)
  }

  async saveArtifact(buffer, ext = 'jpg') {
    const id = `${uid('art')}.${ext}`
    await fs.writeFile(this.artifactPath(id), buffer, { mode: 0o600 })
    return id
  }

  botWorkspace(botId) {
    return path.join(this.workspaceDir, botId)
  }

  sharedWorkspace() {
    return path.join(this.workspaceDir, 'shared')
  }

  async ensureSharedWorkspace() {
    const dir = this.sharedWorkspace()
    await ensureDir(dir)
    return dir
  }

  async ensureBotWorkspace(botId) {
    const dir = this.botWorkspace(botId)
    await ensureDir(dir)
    return dir
  }
}
