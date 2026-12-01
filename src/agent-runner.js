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
  constructor({ ctx, store, desktop, bus, config, confirmations, logger }) {
    this.ctx = ctx
    this.store = store
    this.desktop = desktop
    this.bus = bus
    this.config = config
    this.confirmations = confirmations
    this.logger = logger
    this.statuses = new Map()
    this.chains = new Map()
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
    const builtins = createBuiltinTools({ ctx: this.ctx, bot, workspace, runner: this, store: this.store })
      .filter((tool) => !disableInterbot || !['send_bot_message', 'create_bot', 'list_bots'].includes(tool.name))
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

  async executeTool(bot, tool, args, signal, kind, groupId) {
    const blocked = this.permissionDenied(bot, tool.name, args)
    if (blocked) return { content: [{ type: 'text', text: blocked }], isError: true }
    const risk = classifyToolCall(tool.name, args)
    if (risk && bot.permissionLevel !== 'root') {
      const approved = await this.confirmations.request({ bot, groupId, tool: tool.name, args, reason: risk, signal })
      if (!approved) return { content: [{ type: 'text', text: `Ação "${tool.name}" exige confirmação do humano e foi negada.` }], isError: true }
    }
    let value
    let isError = false
    try {
      value = await tool.execute(args, { signal })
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
      tool: tool.name,
      args: redact(args),
      risk,
      result: redact(truncate(contentText(content), 900)),
      isError
    })
    this.emit({ type: 'audit.updated' })
    return { content, isError, value }
  }

  async runTurn(bot, { prompt, groupId = null, chatKey = null, kind = 'chat', disableInterbot = false } = {}) {
    const previous = this.chains.get(bot.id) ?? Promise.resolve()
    const task = previous.then(() => this.runTurnInternal(bot, { prompt, groupId, chatKey, kind, disableInterbot }))
    this.chains.set(bot.id, task.then(() => {}, () => {}))
    return task
  }

  async runTurnInternal(bot, { prompt, groupId, kind, disableInterbot = false }) {
    if (this.disposed) throw new Error('plugin de bots descarregado')
    if (this.killSwitch) throw new Error('kill switch ativo')
    if (bot.paused) throw new Error('bot pausado')
    this.checkBudget(bot)
    await this.store.ensureSharedWorkspace()
    const controller = new AbortController()
    this.controllers.set(bot.id, controller)
    this.stoppedTurns.delete(bot.id)
    this.turnStartedAt.set(bot.id, now())
    const timeoutMs = Math.max(10000, Math.min(1800000, Number(bot.turnTimeoutMs) || this.config.turnTimeoutMs || DEFAULT_TIMEOUT_MS))
    const timer = setTimeout(() => controller.abort(new Error(`tempo máximo de turno excedido (${Math.round(timeoutMs / 1000)}s)`)), timeoutMs)
    timer.unref?.()
    this.artifacts.delete(bot.id)
    this.setStatus(bot.id, 'thinking', { task: 'entendendo o pedido' })
    const usage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 }
    let steps = 0
    let finalText = ''
    let lastText = ''
    const traceStartedAt = now()
    const traceSteps = []
    let traceLlmCalls = 0
    let traceToolCalls = 0
    let traceErrors = 0
    let lastCallUsage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 }
    try {
      const tools = this.buildTools(bot, { disableInterbot })
      const toolList = [...tools.values()]
      const system = this.systemPrompt(bot, kind, groupId)
      const messages = [{ role: 'user', content: [{ type: 'text', text: prompt }] }]
      const maxSteps = Math.max(1, Math.min(80, bot.limits.maxSteps || 24))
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
          const outcome = await this.executeTool(bot, tool, args, controller.signal, kind, groupId)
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
      bot.lastActivityAt = now()
      bot.currentTask = completed.text ? truncate(completed.text, 160) : ''
      this.store.upsertBot(bot)
      this.setStatus(bot.id, 'idle', { task: '', lastActivityAt: bot.lastActivityAt })
      this.emit({ type: 'bot.cost', botId: bot.id, ...this.costFor(bot.id) })
      return completed
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      bot.lastActivityAt = now()
      this.store.upsertBot(bot)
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
      this.store.addAudit({ kind: 'turn-error', botId: bot.id, groupId, tool: 'model', args: { kind }, risk: null, result: message })
      this.emit({ type: 'audit.updated' })
      throw error
    } finally {
      clearTimeout(timer)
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

  async sendInterbot(fromBot, toBot, text, { wait = false, signal = null } = {}) {
    if (!fromBot || !toBot) throw new Error('bots inválidos')
    if (fromBot.id === toBot.id) throw new Error('não fale consigo mesmo')
    const depth = this.interbotDepth.get(fromBot.id) ?? 0
    if (depth >= 3) throw new Error('limite de encadeamento entre bots atingido')
    const message = this.store.addInterbot({
      fromBotId: fromBot.id,
      fromName: fromBot.name,
      toBotId: toBot.id,
      toName: toBot.name,
      text: String(text ?? '').slice(0, 8000),
      wait: Boolean(wait)
    })
    this.emit({ type: 'interbot.message', message })
    if (wait) return this.runInterbotTurn(fromBot, toBot, text, signal)
    void this.runInterbotTurn(fromBot, toBot, text, signal).catch(() => {})
    return null
  }

  async runInterbotTurn(fromBot, toBot, text, signal) {
    const depth = (this.interbotDepth.get(toBot.id) ?? 0) + 1
    this.interbotDepth.set(toBot.id, depth)
    try {
      const prompt = `[MENSAGEM DIRETA DE BOT — fora de grupo]\nDe: ${fromBot.name} (bot)\nPara: ${toBot.name}\n\n${text}\n\nResponda à mensagem acima de forma curta. Se precisar de um dado que só ${fromBot.name} tem, peça de volta com send_bot_message.`
      const result = await this.runTurn(toBot, { prompt, kind: 'interbot' })
      const reply = String(result.text ?? '').trim()
      if (reply) {
        const record = this.store.addInterbot({
          fromBotId: toBot.id,
          fromName: toBot.name,
          toBotId: fromBot.id,
          toName: fromBot.name,
          text: reply,
          reply: true
        })
        this.emit({ type: 'interbot.message', message: record })
      }
      return reply
    } finally {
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

  cancelTurn(botId) {
    const controller = this.controllers.get(botId)
    if (!controller) return false
    try { controller.abort(new Error('cancelado pelo humano')) } catch {}
    return true
  }

  stopTurn(botId) {
    const bot = this.store.getBot(botId)
    if (!bot) return false
    const active = this.controllers.has(botId)
    if (active) {
      this.stoppedTurns.add(botId)
      this.cancelTurn(botId)
    }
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
    this.cancelTurn(botId)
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
    for (const [botId, controller] of this.controllers) {
      try { controller.abort(new Error('kill switch')) } catch {}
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
    try { this.stopAll() } catch {}
    if (this.watchdog) clearInterval(this.watchdog)
    this.leases.clear()
    this.controllers.clear()
    this.turnStartedAt.clear()
  }
}
