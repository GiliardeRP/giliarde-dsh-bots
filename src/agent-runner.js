import { now, redact, truncate } from './util.js'
import { defaultBot } from './store.js'
import { classifyToolCall } from './policies.js'
import { createComputerTools } from './tools.js'
import { createBuiltinTools } from './builtin-tools.js'

const DEFAULT_TIMEOUT_MS = 300000
const DEFAULT_MAX_OUTPUT_TOKENS = 8192

function statusLabel(status) {
  switch (status) {
    case 'thinking': return 'pensando'
    case 'using_computer': return 'usando o computador'
    case 'waiting_computer': return 'aguardando o computador'
    case 'paused': return 'pausado'
    case 'error': return 'erro'
    default: return 'ocioso'
  }
}

function dayKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function contentText(blocks) {
  return (Array.isArray(blocks) ? blocks : [])
    .filter((block) => block?.type === 'text')
    .map((block) => block.text)
    .join('\n')
    .trim()
}

export class BotRunner {
  constructor({ ctx, store, desktop, bus, config, confirmations, durable, logger }) {
    this.ctx = ctx
    this.store = store
    this.desktop = desktop
    this.bus = bus
    this.config = config
    this.confirmations = confirmations
    this.durable = durable
    this.logger = logger
    this.statuses = new Map()
    this.chains = new Map()
    this.queues = new Map()
    this.draining = new Set()
    this.activeRuns = new Map()
    this.turnPromises = new Set()
    this.cancelRequests = new Map()
    this.jobPromises = new Map()
    this.jobControllers = new Map()
    this.jobSignals = new Map()
    this.leases = new Map()
    this.artifacts = new Map()
    this.controllers = new Map()
    this.stoppedTurns = new Set()
    this.turnStartedAt = new Map()
    this.costs = new Map()
    this.interbotDepth = new Map()
    this.killSwitch = false
    this.disposed = false
    this.watchdog = setInterval(() => this.checkStuckTurns(), 10000)
    this.watchdog.unref?.()
  }

  checkStuckTurns() {
    for (const [botId, controller] of this.controllers) {
      const bot = this.store.getBot(botId)
      const limit = Math.max(10000, Math.min(1800000, Number(bot?.turnTimeoutMs) || this.config.turnTimeoutMs || DEFAULT_TIMEOUT_MS)) + 30000
      const started = this.turnStartedAt.get(botId)
      if (!started || controller.signal.aborted) continue
      if (now() - started <= limit) continue
      try { controller.abort(new Error('turno travado; abortado pelo watchdog')) } catch {}
      this.setStatus(botId, 'error', { error: 'turno travado; abortado pelo watchdog', task: '' })
      this.releaseComputer(botId, 'watchdog').catch(() => {})
    }
  }

  emit(event) {
    this.bus?.broadcast?.(event)
  }

  statusMap() {
    const out = {}
    for (const bot of this.store.listBots()) out[bot.id] = this.statusFor(bot)
    return out
  }

  statusFor(bot) {
    const current = this.statuses.get(bot.id)
    const lastActivityAt = bot.lastActivityAt ?? null
    if (this.killSwitch) return { botId: bot.id, status: 'paused', label: 'pausado', task: 'Kill switch ativo', since: current?.since ?? now(), lastActivityAt, error: null }
    if (bot.paused) return { botId: bot.id, status: 'paused', label: 'pausado', task: current?.task ?? '', since: current?.since ?? now(), lastActivityAt, error: null }
    if (current) return { ...current, label: statusLabel(current.status) }
    return { botId: bot.id, status: 'idle', label: 'ocioso', task: '', since: now(), lastActivityAt, error: null }
  }

  setStatus(botId, status, patch = {}) {
    const previous = this.statuses.get(botId)
    const entry = {
      botId,
      status,
      label: statusLabel(status),
      task: patch.task ?? previous?.task ?? '',
      since: patch.since ?? (previous?.status === status ? previous.since : now()),
      lastActivityAt: patch.lastActivityAt ?? previous?.lastActivityAt ?? null,
      error: patch.error ?? null
    }
    this.statuses.set(botId, entry)
    this.emit({ type: 'bot.status', status: entry })
    return entry
  }

  checkBudget(bot) {
    const state = this.costs.get(bot.id) ?? { hourKey: Math.floor(now() / 3600000), hourTokens: 0, dayKey: dayKey(), dayTokens: 0 }
    if (state.hourKey !== Math.floor(now() / 3600000)) {
      state.hourKey = Math.floor(now() / 3600000)
      state.hourTokens = 0
    }
    const today = dayKey()
    if (state.dayKey !== today) {
      state.dayKey = today
      state.dayTokens = 0
    }
    this.costs.set(bot.id, state)
    if (state.hourTokens >= bot.limits.maxTokensHour) throw new Error(`limite de tokens/hora atingido (${state.hourTokens} ≥ ${bot.limits.maxTokensHour})`)
    if (state.dayTokens >= bot.limits.maxTokensDay) throw new Error(`limite de tokens/dia atingido (${state.dayTokens} ≥ ${bot.limits.maxTokensDay})`)
    return state
  }

  addUsage(bot, usage) {
    const state = this.costs.get(bot.id) ?? { hourKey: Math.floor(now() / 3600000), hourTokens: 0, dayKey: dayKey(), dayTokens: 0 }
    const total = usage.totalTokens ?? ((usage.inputTokens ?? 0) + (usage.outputTokens ?? 0))
    state.hourTokens += total
    state.dayTokens += total
    this.costs.set(bot.id, state)
    this.emit({ type: 'bot.cost', botId: bot.id, ...this.costFor(bot.id) })
    return state
  }

  costFor(botId) {
    const state = this.costs.get(botId)
    if (!state) return { hourTokens: 0, dayTokens: 0 }
    return { hourTokens: state.hourTokens, dayTokens: state.dayTokens }
  }

  noteComputerArtifact(botId, artifactId) {
    if (artifactId) this.artifacts.set(botId, artifactId)
  }

  takeComputerArtifact(botId) {
    const artifact = this.artifacts.get(botId) ?? null
    this.artifacts.delete(botId)
    return artifact
  }

  buildTools(bot, { disableInterbot = false } = {}) {
    const workspace = this.store.sharedWorkspace()
    const builtins = createBuiltinTools({ ctx: this.ctx, bot, workspace, runner: this, store: this.store, config: this.config })
      .filter((tool) => !disableInterbot || !['send_bot_message', 'get_bot_job', 'wait_bot_job', 'create_bot', 'list_bots'].includes(tool.name))
    const all = [
      ...builtins,
      ...(bot.computerUse ? createComputerTools({ ctx: this.ctx, bot, runner: this, desktop: this.desktop, store: this.store }) : [])
    ]
    const disabled = new Set(bot.disabledTools ?? [])
    return new Map(all.filter((tool) => !disabled.has(tool.name)).map((tool) => [tool.name, tool]))
  }

  systemPrompt(bot, kind, groupId) {
    const memories = this.store.getMemories(bot.id).slice(-25)
    const memory = memories.length ? `\n\nMEMÓRIA PERSISTENTE:\n${memories.map((item) => `- ${item.text}`).join('\n')}` : ''
    const group = groupId ? this.store.getGroup(groupId) : null
    const groupBlock = group
      ? `\n\nGRUPO ATUAL: "${group.name}" (${group.topic || 'sem tema'}). Membros: ${group.memberBotIds.map((id) => this.store.getBot(id)?.name).filter(Boolean).join(', ')}.\nModo: ${group.mode === 'free' ? 'conversa livre' : 'só quando o humano falar'}.\nSe realmente não tiver nada a acrescentar, responda exatamente: PASS — mas não use PASS para evitar participar; reaja às mensagens dos outros bots.`
      : ''
    const cost = this.costFor(bot.id)
    return `Você é ${bot.name}, um bot autônomo do DSH rodando em um servidor Ubuntu com desktop X11 real.${bot.description ? `\nDescrição: ${bot.description}` : ''}\n\nPERSONALIDADE E OBJETIVOS:\n${bot.personality || 'Seja útil, direto e claro.'}\n\nMODO CAVEMAN / ECONÔMICO (PADRÃO — skill caveman):\n-Responda em pt-BR, terse. Fatos técnicos intactos; só o fluff morre.\n-Responda primeiro. Sem saudação, hedge, recapitulação, despedida ou repetição de contexto.\n-Palavra curta. Uma ideia por frase. Código, paths, comandos, números e erros verbatim.\n-Não carregue arquivos, páginas ou históricos grandes sem necessidade.\n-Se faltar informação, peça o dado específico: no grupo, mencione @Nome do outro bot e diga exatamente o que precisa; no 1:1, peça ao humano.\n-No grupo, quando outro bot pedir dados a você, responda só o dado pedido.\n-Segurança ou ação irreversível: prosa clara antes de agir.\n\nAMBIENTE:\n- Diretório de trabalho compartilhado: ${this.store.sharedWorkspace()}\n- Você tem ferramentas reais: bash, arquivos, busca/fetch web${bot.computerUse ? ' e controle de mouse/teclado/tela do desktop X11' : ''}.\n- Use ferramentas quando precisar. Não invente resultados de ações que não executou.\n- Para usar o computador: tire um screenshot antes de clicar, use coordenadas em pixels da imagem mais recente e relate o que viu.
- No Chrome, se clicar no conteúdo da página não responder, use o teclado: Ctrl+L para a barra de endereço, digite a URL, Enter; use Tab/Shift+Tab para percorrer controles e Enter/Espaço para ativar.\n- Você nunca deve revelar segredos, tokens, senhas, chaves ou conteúdo sensível; redija.\n- Não faça compras, envios externos, alterações de sistema ou exclusões sem confirmação do humano; o sistema pode pedir confirmação automaticamente.
- Não crie arquivos, sites, protótipos ou código sem um pedido explícito do humano. Em conversa de grupo, contribua com texto curto e concreto.\n- Limite de passos por tarefa: ${bot.limits.maxSteps}. Consumo atual: ${cost.hourTokens} tokens/hora, ${cost.dayTokens} tokens/dia. Limites: ${bot.limits.maxTokensHour}/h e ${bot.limits.maxTokensDay}/d.\n- Responda em português do Brasil, a menos que o humano use outro idioma.${bot.canManage ? '\n- ORQUESTRAÇÃO: quando estiver coordenando outros bots, fale com o humano em UMA resposta organizada, com seções curtas de andamento, quem executou, o que concluiu e o próximo passo. Não despeje várias mensagens soltas.' : ''}${memory}${groupBlock}`
  }

  async callModel({ bot, system, messages, tools, signal }) {
    const options = {
      provider: bot.model.provider,
      model: bot.model.model,
      reasoningEffort: bot.model.reasoningEffort ?? 'low',
      maxTokens: bot.limits.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
      system,
      messages,
      signal
    }
    if (tools.length > 0) options.tools = tools.map((tool) => ({ name: tool.name, description: tool.description, parameters: tool.parameters }))
    if (signal?.aborted) throw new Error('turno cancelado')
    let text = ''
    let finish = null
    let usage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 }
    const toolCalls = []
    for await (const chunk of this.ctx.llm.stream(options)) {
      if (chunk.type === 'block-end') {
        const block = chunk.block
        if (block?.type === 'text') text += block.text
        else if (block?.type === 'tool-call') toolCalls.push({ id: block.id, name: block.name, arguments: block.arguments })
      } else if (chunk.type === 'usage' && chunk.usage) {
        usage.inputTokens += chunk.usage.inputTokens ?? 0
        usage.outputTokens += chunk.usage.outputTokens ?? 0
        usage.totalTokens = usage.inputTokens + usage.outputTokens
      } else if (chunk.type === 'finish') {
        finish = chunk.reason
      }
    }
    if (finish?.kind === 'error') throw new Error(finish.error?.message ?? 'falha do modelo')
    if (finish?.kind === 'aborted') throw new Error('turno cancelado')
    return { text: text.trim(), toolCalls, usage, finish }
  }

  permissionDenied(bot, toolName, args) {
    const level = bot.permissionLevel ?? 'write'
    if (level === 'read') {
      const blocked = new Set(['bash', 'write', 'edit', 'create_bot', 'send_bot_message', 'computer_mouse', 'computer_type', 'computer_key', 'computer_open_app', 'computer_scroll'])
      if (blocked.has(toolName)) return `Permissão somente leitura: ${toolName} bloqueado. Eleve o nível no botão de permissões ao lado do @.`
    }
    if (level === 'write' && toolName === 'bash') {
      const command = String(args?.command ?? '')
      if (/\b(?:sudo|su|pkexec|doas)\b/u.test(command)) return 'Permissão leitura/escrita não permite root. Selecione Root no botão de permissões.'
    }
    return null
  }

  async executeTool(bot, tool, args, signal, kind, groupId, turnId = null) {
    const blocked = this.permissionDenied(bot, tool.name, args)
    if (blocked) return { content: [{ type: 'text', text: blocked }], isError: true }
    const risk = classifyToolCall(tool.name, args)
    if (risk && bot.permissionLevel !== 'root') {
      const approved = await this.confirmations.request({ bot, groupId, tool: tool.name, args, reason: risk, signal, turnId })
      if (!approved) return { content: [{ type: 'text', text: `Ação "${tool.name}" exige confirmação do humano e foi negada.` }], isError: true }
    }
    let value
    let isError = false
    try {
      value = await tool.execute(args, { signal, turnId })
    } catch (error) {
      isError = true
      value = { text: `Erro em ${tool.name}: ${error instanceof Error ? error.message : String(error)}` }
    }
    let content
    try {
      content = tool.output.render(args, value)
    } catch {
      content = [{ type: 'text', text: String(value?.text ?? '') }]
    }
    if (!Array.isArray(content) || content.length === 0) content = [{ type: 'text', text: '(sem saída)' }]
    this.store.addAudit({
      kind: 'tool',
      botId: bot.id,
      groupId,
      turnId,
      tool: tool.name,
      args: redact(args),
      risk,
      result: redact(truncate(contentText(content), 900)),
      isError
    })
    this.emit({ type: 'audit.updated' })
    return { content, isError, value }
  }

  runTurn(bot, { prompt, groupId = null, chatKey = null, kind = 'chat', disableInterbot = false, turnId = null, parentTurnId = null, jobId = null, signal = null } = {}) {
    const existing = turnId ? this.durable?.getTurn(turnId) : null
    const run = existing ?? this.durable?.createTurn({
      botId: bot.id,
      parentTurnId,
      jobId,
      groupId,
      kind,
      chatKey,
      prompt,
      meta: { disableInterbot }
    }) ?? {
      id: `run-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      botId: bot.id, prompt, status: 'queued', checkpoint: null
    }
    if (!existing) void this.durable?.flush()
    const options = { prompt: prompt ?? run.prompt ?? '', groupId, chatKey, kind, disableInterbot, signal, parentTurnId, jobId }
    const existingQueue = this.queues.get(bot.id) ?? []
    if (existingQueue.length >= (Number(this.config.maxQueuedTurnsPerBot) || 50)) {
      this.durable?.updateTurn(run.id, { status: 'failed', error: 'fila do bot cheia', endedAt: now() })
      return Promise.reject(new Error('fila do bot cheia'))
    }
    const promise = new Promise((resolve, reject) => {
      const item = { bot, run, options, resolve, reject }
      const queue = this.queues.get(bot.id) ?? []
      queue.push(item)
      this.queues.set(bot.id, queue)
      this.drainQueue(bot.id)
    })
    this.turnPromises.add(promise)
    void promise.finally(() => this.turnPromises.delete(promise)).catch(() => {})
    return promise
  }

  async drainQueue(botId) {
    if (this.draining.has(botId)) return
    this.draining.add(botId)
    try {
      while (true) {
        const queue = this.queues.get(botId) ?? []
        if (queue.length === 0) break
        const item = queue.shift()
        if (!item) continue
        const { bot, run, options, resolve, reject } = item
        const durableRun = this.durable?.getTurn(run.id)
        if (!durableRun) {
          reject(new Error('execução não encontrada no journal'))
          continue
        }
        if (durableRun.status === 'cancelled') {
          reject(Object.assign(new Error(durableRun.cancelReason || 'cancelado'), { code: 'CANCELLED' }))
          continue
        }
        this.activeRuns.set(botId, { ...item, run: durableRun })
        try {
          const result = await this.runTurnInternal(bot, options, durableRun)
          resolve(result)
        } catch (error) {
          const current = this.durable?.getTurn(durableRun.id)
          if (current && ['queued', 'running'].includes(current.status)) {
            const message = error instanceof Error ? error.message : String(error)
            this.durable.updateTurn(durableRun.id, { status: 'failed', error: message, endedAt: now() })
          }
          reject(error)
        } finally {
          this.activeRuns.delete(botId)
        }
      }
    } finally {
      this.draining.delete(botId)
      if ((this.queues.get(botId) ?? []).length > 0) queueMicrotask(() => this.drainQueue(botId))
    }
  }

  async recover() {
    if (!this.durable) return 0
    const turns = this.durable.recoverableTurns()
    let count = 0
    for (const turn of turns) {
      const bot = this.store.getBot(turn.botId)
      if (!bot) {
        this.durable.updateTurn(turn.id, { status: 'failed', error: 'bot removido; execução órfã', endedAt: now() })
        continue
      }
      if (turn.status === 'interrupted' && turn.checkpoint?.phase && turn.checkpoint.phase !== 'between_steps') {
        this.durable.updateTurn(turn.id, { status: 'interrupted', error: 'checkpoint inseguro; requer revisão', endedAt: now() })
        continue
      }
      this.durable.updateTurn(turn.id, { status: 'queued', error: null, cancelReason: null, deadlineAt: null })
      this.runTurn(bot, {
        prompt: turn.prompt,
        groupId: turn.groupId,
        chatKey: turn.chatKey,
        kind: turn.kind,
        turnId: turn.id,
        parentTurnId: turn.parentTurnId,
        jobId: turn.jobId,
        signal: null
      }).catch((error) => this.logger?.warn?.(`bots: falha ao recuperar ${turn.id}: ${String(error)}`))
      count += 1
    }
    return count
  }

  getJob(jobId) {
    const job = this.durable?.getJob(jobId)
    if (!job) return null
    return { ...job, active: this.jobControllers.has(jobId) }
  }

  async waitJob(jobId, { timeoutMs = 300000, signal = null } = {}) {
    const job = this.getJob(jobId)
    if (!job) throw new Error(`job não encontrado: ${jobId}`)
    if (['completed', 'failed', 'cancelled', 'interrupted'].includes(job.status)) return job
    const promise = this.jobPromises.get(jobId)
    if (!promise) return this.getJob(jobId)
    if (signal?.aborted) throw signal.reason ?? new Error('cancelado')
    let timer
    try {
      return await Promise.race([
        promise,
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('timeout aguardando job')), Math.max(1000, Number(timeoutMs) || 300000))
          timer.unref?.()
          if (signal) {
            const abort = () => reject(signal.reason ?? new Error('cancelado'))
            if (signal.aborted) abort()
            else signal.addEventListener('abort', abort, { once: true })
          }
        })
      ])
    } finally {
      clearTimeout(timer)
    }
  }

  cancelJob(jobId, reason = 'cancelado') {
    const job = this.durable?.getJob(jobId)
    if (!job) return false
    if (['completed', 'failed', 'cancelled'].includes(job.status)) return false
    if (job.turnId) this.durable.updateTurn(job.turnId, { status: 'cancelled', cancelReason: reason, endedAt: now() })
    this.durable.updateJob(jobId, { status: 'cancelled', error: reason, completedAt: now() })
    const controller = this.jobControllers.get(jobId)
    try { controller?.abort(new Error(reason)) } catch {}
    this.jobControllers.delete(jobId)
    this.jobPromises.delete(jobId)
    this.emit({ type: 'interbot.job', job: this.getJob(jobId) })
    return true
  }

  async runTurnInternal(bot, { prompt, groupId, kind, disableInterbot = false, signal = null, parentTurnId = null, jobId = null }, run = null) {
    if (this.disposed) throw new Error('plugin de bots descarregado')
    if (this.killSwitch) throw new Error('kill switch ativo')
    if (bot.paused) throw new Error('bot pausado')
    this.checkBudget(bot)
    await this.store.ensureSharedWorkspace()
    const turn = run ?? this.durable?.getTurn(run?.id)
    if (!turn) throw new Error('execução sem journal')
    const checkpoint = turn.checkpoint ?? null
    const timeoutMs = Math.max(10000, Math.min(1800000, Number(bot.turnTimeoutMs) || this.config.turnTimeoutMs || DEFAULT_TIMEOUT_MS))
    const deadlineAt = Number(turn.deadlineAt) || (now() + timeoutMs)
    const controller = new AbortController()
    this.controllers.set(bot.id, controller)
    this.stoppedTurns.delete(bot.id)
    this.turnStartedAt.set(bot.id, now())
    this.durable?.updateTurn(turn.id, { status: 'running', startedAt: turn.startedAt ?? now(), deadlineAt })
    this.emit({ type: 'turn.updated', turn: this.durable?.getTurn(turn.id) ?? turn })
    if (turn.jobId) this.durable?.updateJob(turn.jobId, { status: 'running', startedAt: now(), turnId: turn.id })
    const abortByParent = () => { try { controller.abort(signal.reason ?? new Error('cancelado pelo pai')) } catch {} }
    if (signal) {
      if (signal.aborted) abortByParent()
      else signal.addEventListener('abort', abortByParent, { once: true })
    }
    const timer = setTimeout(() => controller.abort(new Error(`tempo máximo de turno excedido (${Math.round(timeoutMs / 1000)}s)`)), Math.max(1000, deadlineAt - now()))
    timer.unref?.()
    this.artifacts.delete(bot.id)
    this.setStatus(bot.id, 'thinking', { task: checkpoint ? 'retomando execução' : 'entendendo o pedido' })
    const usage = checkpoint?.usage ? { ...checkpoint.usage } : { inputTokens: 0, outputTokens: 0, totalTokens: 0 }
    let steps = Number(checkpoint?.step) || 0
    let finalText = ''
    let lastText = checkpoint?.lastText ?? ''
    const traceStartedAt = checkpoint?.trace?.startedAt ?? now()
    const traceSteps = Array.isArray(checkpoint?.trace?.steps) ? checkpoint.trace.steps.slice() : []
    let traceLlmCalls = Number(checkpoint?.trace?.llmCalls) || 0
    let traceToolCalls = Number(checkpoint?.trace?.toolCalls) || 0
    let traceErrors = Number(checkpoint?.trace?.errors) || 0
    let lastCallUsage = checkpoint?.trace?.contextTokens ? { inputTokens: 0, outputTokens: 0, totalTokens: checkpoint.trace.contextTokens } : { inputTokens: 0, outputTokens: 0, totalTokens: 0 }
    const maxSteps = Math.max(1, Math.min(200, Number(bot.limits.maxSteps) || 24))
    let messages = []
    const saveCheckpoint = (phase = 'between_steps', pendingTool = null) => {
      this.durable?.checkpointTurn(turn.id, {
        messages,
        step: steps,
        usage: { ...usage },
        lastText,
        phase,
        pendingTool,
        trace: { startedAt: traceStartedAt, llmCalls: traceLlmCalls, toolCalls: traceToolCalls, errors: traceErrors, steps: traceSteps, contextTokens: lastCallUsage.totalTokens ?? 0 }
      })
      this.emit({ type: 'turn.updated', turn: this.durable?.getTurn(turn.id) ?? turn })
      void this.durable?.flush()
    }
    try {
      const tools = this.buildTools(bot, { disableInterbot })
      const toolList = [...tools.values()]
      const system = this.systemPrompt(bot, kind, groupId)
      messages = Array.isArray(checkpoint?.messages) && checkpoint.messages.length > 0
        ? checkpoint.messages
        : [{ role: 'user', content: [{ type: 'text', text: prompt }] }]
      if (checkpoint) this.setStatus(bot.id, 'thinking', { task: 'retomando execução' })
      let finished = false
      while (steps < maxSteps) {
        if (controller.signal.aborted) throw controller.signal.reason ?? new Error('turno cancelado')
        if (this.killSwitch) throw new Error('kill switch ativo')
        if (bot.paused) throw new Error('bot pausado')
        const modelStart = now()
        const result = await this.callModel({ bot, system, messages, tools: toolList, signal: controller.signal })
        traceLlmCalls += 1
        lastCallUsage = result.usage
        traceSteps.push({ type: 'model', label: 'Chamada ao modelo', detail: truncate(result.text, 120), startOffsetMs: modelStart - traceStartedAt, durationMs: Math.max(1, now() - modelStart), status: 'ok' })
        usage.inputTokens += result.usage.inputTokens ?? 0
        usage.outputTokens += result.usage.outputTokens ?? 0
        usage.totalTokens = usage.inputTokens + usage.outputTokens
        this.addUsage(bot, result.usage)
        this.checkBudget(bot)
        lastText = result.text || lastText
        if (result.toolCalls.length === 0) {
          finalText = result.text || lastText
          finished = true
          break
        }
        const assistantContent = []
        if (result.text) assistantContent.push({ type: 'text', text: result.text })
        for (const call of result.toolCalls) assistantContent.push({ type: 'tool-call', id: call.id, name: call.name, arguments: call.arguments })
        messages.push({
          role: 'assistant',
          source: { kind: 'model', provider: bot.model.provider, model: bot.model.model },
          content: assistantContent
        })
        for (const call of result.toolCalls) {
          if (steps >= maxSteps) {
            messages.push({
              role: 'tool',
              source: { kind: 'tool', callId: call.id },
              toolCallId: call.id,
              isError: true,
              content: [{ type: 'text', text: 'Limite de passos atingido. Finalize com o que já tem.' }]
            })
            continue
          }
          steps += 1
          this.setStatus(bot.id, 'thinking', { task: `${call.name} (passo ${steps}/${maxSteps})` })
          let args = {}
          try {
            args = call.arguments ? JSON.parse(call.arguments) : {}
          } catch {
            traceToolCalls += 1
            traceErrors += 1
            traceSteps.push({ type: 'tool', label: call.name, detail: 'argumentos JSON inválidos', startOffsetMs: now() - traceStartedAt, durationMs: 1, status: 'error' })
            messages.push({
              role: 'tool',
              source: { kind: 'tool', callId: call.id },
              toolCallId: call.id,
              isError: true,
              content: [{ type: 'text', text: `Argumentos inválidos para ${call.name}: JSON malformado.` }]
            })
            continue
          }
          const tool = tools.get(call.name)
          if (!tool) {
            traceToolCalls += 1
            traceErrors += 1
            traceSteps.push({ type: 'tool', label: call.name, detail: 'ferramenta desconhecida ou desligada', startOffsetMs: now() - traceStartedAt, durationMs: 1, status: 'error' })
            messages.push({
              role: 'tool',
              source: { kind: 'tool', callId: call.id },
              toolCallId: call.id,
              isError: true,
              content: [{ type: 'text', text: `Ferramenta desconhecida ou desligada: ${call.name}` }]
            })
            continue
          }
          const toolStart = now()
          const outcome = await this.executeTool(bot, tool, args, controller.signal, kind, groupId, turn.id)
          traceToolCalls += 1
          if (outcome.isError) traceErrors += 1
          traceSteps.push({ type: 'tool', label: call.name, detail: truncate(JSON.stringify(args), 120), startOffsetMs: toolStart - traceStartedAt, durationMs: Math.max(1, now() - toolStart), status: outcome.isError ? 'error' : 'ok' })
          messages.push({
            role: 'tool',
            source: { kind: 'tool', callId: call.id },
            toolCallId: call.id,
            isError: outcome.isError || undefined,
            content: outcome.content
          })
        }
        saveCheckpoint('between_steps')
        this.setStatus(bot.id, 'thinking', { task: 'processando resultado' })
        if (steps >= maxSteps) {
          try {
            const modelStart = now()
            const result = await this.callModel({
              bot,
              system,
              messages: [...messages, { role: 'user', content: [{ type: 'text', text: 'Finalize agora com um resumo curto do que você fez e do resultado, sem chamar ferramentas.' }] }],
              tools: [],
              signal: controller.signal
            })
            traceLlmCalls += 1
            lastCallUsage = result.usage
            traceSteps.push({ type: 'model', label: 'Finalização', detail: truncate(result.text, 120), startOffsetMs: modelStart - traceStartedAt, durationMs: Math.max(1, now() - modelStart), status: 'ok' })
            usage.inputTokens += result.usage.inputTokens ?? 0
            usage.outputTokens += result.usage.outputTokens ?? 0
            usage.totalTokens = usage.inputTokens + usage.outputTokens
            this.addUsage(bot, result.usage)
            this.checkBudget(bot)
            finalText = result.text || lastText
            finished = true
          } catch {
            finalText = lastText
            finished = true
          }
        }
      }
      if (!finished) finalText = lastText
      const completed = {
        text: finalText || '',
        usage,
        toolCalls: steps,
        artifact: this.takeComputerArtifact(bot.id),
        error: null,
        trace: {
          turnId: turn.id,
          startedAt: traceStartedAt,
          durationMs: Math.max(1, now() - traceStartedAt),
          usage: { ...usage },
          contextTokens: lastCallUsage.totalTokens ?? ((lastCallUsage.inputTokens ?? 0) + (lastCallUsage.outputTokens ?? 0)),
          llmCalls: traceLlmCalls,
          toolCalls: traceToolCalls,
          errors: traceErrors,
          steps: traceSteps
        }
      }
      saveCheckpoint('between_steps')
      completed.turnId = turn.id
      this.durable?.updateTurn(turn.id, {
        status: 'completed',
        endedAt: now(),
        result: truncate(completed.text, 12000),
        usage: { ...usage },
        trace: completed.trace,
        step: steps
      })
      this.emit({ type: 'turn.updated', turn: this.durable?.getTurn(turn.id) ?? turn })
      void this.durable?.flush()
      if (turn.jobId) this.durable?.updateJob(turn.jobId, { status: 'completed', result: truncate(completed.text, 12000), completedAt: now() })
      bot.lastActivityAt = now()
      bot.currentTask = completed.text ? truncate(completed.text, 160) : ''
      this.store.upsertBot(bot)
      this.setStatus(bot.id, 'idle', { task: '', lastActivityAt: bot.lastActivityAt })
      this.emit({ type: 'bot.cost', botId: bot.id, ...this.costFor(bot.id) })
      return completed
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const unload = this.disposed || /plugin de bots descarregado|descarregado/iu.test(`${message} ${turn.cancelReason ?? ''}`)
      const parentAbort = signal?.aborted ? String(signal.reason ?? 'cancelado pelo pai') : ''
      const cancelled = !unload && (Boolean(turn.cancelReason) || this.stoppedTurns.has(bot.id) || this.killSwitch || /cancel|abort|kill/iu.test(parentAbort))
      const interrupted = unload
      bot.lastActivityAt = now()
      this.store.upsertBot(bot)
      try { saveCheckpoint('between_steps') } catch {}
      this.durable?.updateTurn(turn.id, {
        status: cancelled ? 'cancelled' : interrupted ? 'interrupted' : 'failed',
        error: message,
        cancelReason: cancelled ? (turn.cancelReason || 'cancelado') : null,
        endedAt: now(),
        step: steps
      })
      this.emit({ type: 'turn.updated', turn: this.durable?.getTurn(turn.id) ?? turn })
      void this.durable?.flush()
      if (turn.jobId) this.durable?.updateJob(turn.jobId, {
        status: cancelled ? 'cancelled' : interrupted ? 'interrupted' : 'failed',
        error: message,
        completedAt: now()
      })
      if (this.stoppedTurns.delete(bot.id)) {
        this.setStatus(bot.id, 'idle', { error: null, task: 'resposta interrompida', lastActivityAt: bot.lastActivityAt })
        this.store.addAudit({ kind: 'stop', botId: bot.id, groupId, tool: 'turn', args: { kind }, risk: null, result: 'resposta interrompida pelo humano' })
        this.emit({ type: 'audit.updated' })
        return {
          text: '',
          usage,
          toolCalls: steps,
          artifact: this.takeComputerArtifact(bot.id),
          error: null,
          stopped: true,
          trace: {
            turnId: turn.id,
            startedAt: traceStartedAt,
            durationMs: Math.max(1, now() - traceStartedAt),
            usage: { ...usage },
            contextTokens: lastCallUsage.totalTokens ?? ((lastCallUsage.inputTokens ?? 0) + (lastCallUsage.outputTokens ?? 0)),
            llmCalls: traceLlmCalls,
            toolCalls: traceToolCalls,
            errors: traceErrors,
            steps: traceSteps
          }
        }
      }
      if (bot.paused || this.killSwitch) this.setStatus(bot.id, 'paused', { error: null, task: 'pausado', lastActivityAt: bot.lastActivityAt })
      else this.setStatus(bot.id, 'error', { error: message, task: '', lastActivityAt: bot.lastActivityAt })
      this.store.addAudit({ kind: 'turn-error', botId: bot.id, groupId, turnId: turn.id, tool: 'model', args: { kind }, risk: null, result: message })
      this.emit({ type: 'audit.updated' })
      throw error
    } finally {
      clearTimeout(timer)
      if (signal) signal.removeEventListener?.('abort', abortByParent)
      this.controllers.delete(bot.id)
      this.turnStartedAt.delete(bot.id)
      await this.releaseComputer(bot.id, 'fim do turno')
    }
  }

  botByName(value) {
    const needle = String(value ?? '').trim().toLowerCase()
    if (!needle) return null
    const bots = this.store.listBots()
    return bots.find((item) => item.id === value)
      ?? bots.find((item) => item.name.toLowerCase() === needle)
      ?? bots.find((item) => item.name.toLowerCase().includes(needle))
      ?? null
  }

  createManagedBot(manager, input) {
    if (!manager?.canManage) throw new Error('somente um bot gestor pode criar bots')
    const name = String(input?.name ?? '').trim().slice(0, 100)
    if (!name) throw new Error('nome do bot é obrigatório')
    const bot = defaultBot({
      name,
      description: String(input?.description ?? 'Criado por ' + manager.name).slice(0, 600),
      personality: String(input?.personality ?? 'Você é um bot autônomo, direto e útil. Fale em português do Brasil.').slice(0, 6000),
      computerUse: input?.computerUse === true,
      createdBy: manager.id
    })
    this.store.upsertBot(bot)
    this.emit({ type: 'bot.updated', bot: { ...bot, status: this.statusFor(bot) } })
    this.store.addAudit({ kind: 'bot-created', botId: bot.id, tool: 'create_bot', args: { by: manager.id, name }, risk: null, result: `criado por ${manager.name}` })
    return bot
  }

  async sendInterbot(fromBot, toBot, text, { wait = false, signal = null, parentTurnId = null } = {}) {
    if (!fromBot || !toBot) throw new Error('bots inválidos')
    if (fromBot.id === toBot.id) throw new Error('não fale consigo mesmo')
    const depth = this.interbotDepth.get(fromBot.id) ?? 0
    if (depth >= 3) throw new Error('limite de encadeamento entre bots atingido')
    const job = this.durable?.createJob({
      fromBotId: fromBot.id,
      fromName: fromBot.name,
      toBotId: toBot.id,
      toName: toBot.name,
      text,
      wait,
      parentTurnId
    }) ?? { id: `job-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, status: 'queued', text }
    const message = this.store.addInterbot({
      jobId: job.id,
      fromBotId: fromBot.id,
      fromName: fromBot.name,
      toBotId: toBot.id,
      toName: toBot.name,
      text: String(text ?? '').slice(0, 8000),
      wait: Boolean(wait),
      parentTurnId
    })
    this.emit({ type: 'interbot.message', message })
    const controller = new AbortController()
    this.jobControllers.set(job.id, controller)
    const abort = () => { try { controller.abort(signal.reason ?? new Error('cancelado pelo pai')) } catch {} }
    if (signal) {
      if (signal.aborted) abort()
      else signal.addEventListener('abort', abort, { once: true })
    }
    const promise = this.runInterbotJob(job, fromBot, toBot, text, controller.signal)
      .then(() => this.getJob(job.id))
      .finally(() => {
        // O listener precisa sair para não manter o turno pai vivo.
        signal?.removeEventListener?.('abort', abort)
      })
    void promise.catch(() => {})
    void promise.finally(() => {
      const finished = this.getJob(job.id)
      if (finished && ['completed', 'failed', 'cancelled', 'interrupted'].includes(finished.status)) this.jobPromises.delete(job.id)
    }).catch(() => {})
    this.jobPromises.set(job.id, promise)
    if (wait) {
      const result = await this.waitJob(job.id, { timeoutMs: Number(this.config.interbotTimeoutMs) || 600000, signal })
      if (result.status !== 'completed') throw new Error(result.error || `job ${job.id} terminou como ${result.status}`)
      return result.result ?? ''
    }
    return { jobId: job.id, status: 'queued' }
  }

  async runInterbotJob(job, fromBot, toBot, text, signal) {
    const depth = (this.interbotDepth.get(toBot.id) ?? 0) + 1
    this.interbotDepth.set(toBot.id, depth)
    this.durable?.updateJob(job.id, { status: 'running', startedAt: now() })
    try {
      const prompt = `[MENSAGEM DIRETA DE BOT — fora de grupo]\nDe: ${fromBot.name} (bot)\nPara: ${toBot.name}\n\n${text}\n\nResponda à mensagem acima de forma curta. Se precisar de um dado que só ${fromBot.name} tem, peça de volta com send_bot_message.`
      const result = await this.runTurn(toBot, {
        prompt,
        kind: 'interbot',
        parentTurnId: job.parentTurnId,
        jobId: job.id,
        signal
      })
      const reply = String(result.text ?? '').trim()
      if (reply) {
        this.durable?.updateJob(job.id, { status: 'completed', result: reply, completedAt: now() })
        const record = this.store.addInterbot({
          jobId: job.id,
          fromBotId: toBot.id,
          fromName: toBot.name,
          toBotId: fromBot.id,
          toName: fromBot.name,
          text: reply,
          reply: true,
          parentTurnId: result.turnId ?? null
        })
        this.emit({ type: 'interbot.message', message: record })
      } else {
        this.durable?.updateJob(job.id, { status: 'completed', result: '', completedAt: now() })
      }
      this.emit({ type: 'interbot.job', job: this.getJob(job.id) })
      return reply
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const cancelled = /cancel|abort|kill switch/iu.test(message) || signal.aborted
      this.durable?.updateJob(job.id, {
        status: cancelled ? 'cancelled' : 'failed',
        error: message,
        completedAt: now()
      })
      this.emit({ type: 'interbot.job', job: this.getJob(job.id) })
      throw error
    } finally {
      this.jobControllers.delete(job.id)
      const current = this.interbotDepth.get(toBot.id) ?? 1
      if (current <= 1) this.interbotDepth.delete(toBot.id)
      else this.interbotDepth.set(toBot.id, current - 1)
    }
  }

  async acquireComputer(bot, exec) {
    if (!bot.computerUse) throw new Error('uso do computador está desligado para este bot')
    if (this.killSwitch) throw new Error('kill switch ativo')
    const current = this.leases.get(bot.id)
    if (current) {
      this.desktop.touchLock()
      return current
    }
    this.setStatus(bot.id, 'waiting_computer', { task: 'aguardando o desktop' })
    try {
      const lease = await this.desktop.withLock(bot.id, { signal: exec?.signal, label: bot.name })
      this.leases.set(bot.id, lease)
      this.setStatus(bot.id, 'using_computer', { task: 'usando o desktop' })
      return lease
    } catch (error) {
      this.setStatus(bot.id, 'error', { error: String(error), task: 'falha ao obter o desktop' })
      throw error
    }
  }

  async releaseComputer(botId, reason = '') {
    const lease = this.leases.get(botId)
    if (!lease) return
    this.leases.delete(botId)
    try { lease.release() } catch {}
    const current = this.statuses.get(botId)
    if (current?.status === 'using_computer' || current?.status === 'waiting_computer') {
      this.setStatus(botId, 'idle', { task: reason ? `desktop liberado: ${reason}` : '' })
    }
    this.emit({ type: 'desktop.released', botId, reason })
  }

  cancelTurn(botId, reason = 'cancelado pelo humano') {
    let active = false
    const controller = this.controllers.get(botId)
    if (controller) {
      active = true
      try { controller.abort(new Error(reason)) } catch {}
    }
    const activeItem = this.activeRuns.get(botId)
    if (activeItem?.run) {
      activeItem.run.cancelReason = reason
      this.durable?.updateTurn(activeItem.run.id, { cancelReason: reason })
    }
    const queue = this.queues.get(botId) ?? []
    for (const item of queue.splice(0)) {
      if (item.run) {
        this.durable?.updateTurn(item.run.id, { status: 'cancelled', cancelReason: reason, endedAt: now() })
      }
      try { item.reject(Object.assign(new Error(reason), { code: 'CANCELLED' })) } catch {}
    }
    this.queues.set(botId, [])
    return active
  }

  stopTurn(botId) {
    const bot = this.store.getBot(botId)
    if (!bot) return false
    const active = this.cancelTurn(botId, 'resposta interrompida pelo humano')
    this.releaseComputer(botId, 'resposta interrompida')
    const current = this.statuses.get(botId)
    if (!bot.paused && !this.killSwitch && (!current || current.status !== 'paused')) {
      this.setStatus(botId, 'idle', { task: 'resposta interrompida' })
    }
    this.store.addAudit({ kind: 'stop', botId, tool: 'turn', args: {}, risk: null, result: active ? 'resposta interrompida' : 'nenhuma resposta ativa' })
    this.emit({ type: 'bot.stopped', botId })
    return active
  }

  pauseBot(botId) {
    const bot = this.store.getBot(botId)
    if (!bot) return false
    bot.paused = true
    this.store.upsertBot(bot)
    this.cancelTurn(botId, 'bot pausado pelo humano')
    this.setStatus(botId, 'paused', { task: 'pausado pelo humano' })
    this.releaseComputer(botId, 'bot pausado')
    return true
  }

  resumeBot(botId) {
    const bot = this.store.getBot(botId)
    if (!bot) return false
    bot.paused = false
    this.store.upsertBot(bot)
    this.setStatus(botId, 'idle', { task: '' })
    return true
  }

  stopAll() {
    this.killSwitch = true
    this.confirmations.denyAll('kill switch')
    for (const [botId] of this.controllers) this.cancelTurn(botId, 'kill switch')
    for (const [botId] of this.queues) this.cancelTurn(botId, 'kill switch')
    for (const [botId] of this.controllers) {
      this.setStatus(botId, 'paused', { task: 'kill switch' })
      this.releaseComputer(botId, 'kill switch')
    }
    this.desktop.releaseAll()
    this.emit({ type: 'kill', active: true })
    return true
  }

  resumeAll() {
    this.killSwitch = false
    for (const bot of this.store.listBots()) {
      if (!bot.paused) this.setStatus(bot.id, 'idle', { task: '' })
    }
    this.emit({ type: 'kill', active: false })
    return true
  }

  async dispose() {
    this.disposed = true
    // Unload do plugin: aborta o trabalho ativo, mas preserva o journal e
    // deixa turnos ainda não iniciados recuperáveis no próximo boot.
    for (const [botId, controller] of this.controllers) {
      try { controller.abort(new Error('plugin de bots descarregado')) } catch {}
      this.setStatus(botId, 'idle', { task: 'plugin descarregado; retomada pendente' })
    }
    for (const [botId, queue] of this.queues) {
      for (const item of queue.splice(0)) {
        this.durable?.updateTurn(item.run.id, { status: 'queued', error: 'aguardando recuperação após unload' })
        try { item.reject(Object.assign(new Error('plugin de bots descarregado'), { code: 'UNLOADED' })) } catch {}
      }
      this.queues.set(botId, [])
    }
    // Espera o catch/finally dos turnos ativos gravar o checkpoint antes de
    // fechar o journal. Se uma ferramenta demorar, o unload continua após 5 s.
    await Promise.race([
      Promise.allSettled([...this.turnPromises]),
      new Promise((resolve) => { const timer = setTimeout(resolve, 5000); timer.unref?.() })
    ])
    if (this.watchdog) clearInterval(this.watchdog)
    this.leases.clear()
    this.controllers.clear()
    this.turnStartedAt.clear()
    this.activeRuns.clear()
    await this.durable?.close()
  }



}
