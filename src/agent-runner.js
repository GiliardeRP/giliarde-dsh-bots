import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { now, redact, truncate } from './util.js'
import { chatKeyForBot, defaultBot, defaultMessage } from './store.js'
import { classifyToolCall } from './policies.js'
import { capabilitiesFor, capabilityDenied } from './capabilities.js'
import { JobRegistry } from './job-registry.js'
import { InboxStore } from './inbox.js'
import { Outbox } from './outbox.js'
import { RuntimeDb } from './runtime-db.js'
import { TaskBudgetManager, BudgetPausedError, StagnationError } from './task-budget.js'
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
    this.activeTurns = new Map()
    this.turnControllers = new Map()
    this.turnPromises = new Set()
    this.cancelRequests = new Map()
    this.jobPromises = new Map()
    this.jobControllers = new Map()
    this.chatChains = new Map()
    this.jobSignals = new Map()
    this.jobRegistry = new JobRegistry(store.rootDir)
    this.jobRegistryLoaded = false
    this.inbox = new InboxStore(store.rootDir)
    this.inboxLoaded = false
    this.outbox = new Outbox(store.rootDir)
    this.outboxLoaded = false
    this.runtimeDb = new RuntimeDb(store.rootDir)
    this.taskBudget = new TaskBudgetManager({ runtimeDb: this.runtimeDb, config: this.config, logger })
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
    this.startedTurns = 0
    this.completedTurns = 0
    this.failedTurns = 0
    this.partialTurns = 0
    this.commCalls = new Map()
    this.watchdog.unref?.()
  }

  metricsSnapshot() {
    const jobs = this.durable?.listJobs({ limit: 5000 }) ?? []
    const byStatus = {}
    for (const job of jobs) byStatus[job.status] = (byStatus[job.status] ?? 0) + 1
    return {
      at: now(),
      turns: { started: this.startedTurns, completed: this.completedTurns, failed: this.failedTurns, partial: this.partialTurns },
      queues: Object.fromEntries([...this.queues].map(([botId, queue]) => [botId, queue.length])),
      jobs: { total: jobs.length, byStatus },
      budgets: this.taskBudget.summary()
    }
  }

  checkStuckTurns() {
    for (const [turnId, controller] of this.turnControllers) {
      const turn = this.durable?.getTurn(turnId)
      const bot = turn ? this.store.getBot(turn.botId) : null
      if (!turn || !bot) continue
      const limit = Math.max(10000, Math.min(1800000, Number(bot.turnTimeoutMs) || this.config.turnTimeoutMs || DEFAULT_TIMEOUT_MS)) + 30000
      const started = this.turnStartedAt.get(turnId)
      if (!started || controller.signal.aborted) continue
      if (now() - started <= limit) continue
      try { controller.abort(new Error('turno travado; abortado pelo watchdog')) } catch {}
      this.setStatus(bot.id, 'error', { error: 'turno travado; abortado pelo watchdog', task: '' })
      if (this.activeCount(bot.id) <= 1) this.releaseComputer(bot.id, 'watchdog').catch(() => {})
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
    const maxHour = Number(bot.limits.maxTokensHour)
    const maxDay = Number(bot.limits.maxTokensDay)
    // 0 significa ilimitado; não comparar com zero (todo consumo seria >= 0).
    if (maxHour > 0 && state.hourTokens >= maxHour) throw new Error(`limite de tokens/hora atingido (${state.hourTokens} ≥ ${maxHour})`)
    if (maxDay > 0 && state.dayTokens >= maxDay) throw new Error(`limite de tokens/dia atingido (${state.dayTokens} ≥ ${maxDay})`)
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
    const computer = bot.computerUse ? createComputerTools({ ctx: this.ctx, bot, runner: this, desktop: this.desktop, store: this.store }) : []
    for (const tool of computer) tool.replaySafe = ['computer_screenshot', 'computer_windows'].includes(tool.name)
    const all = [...builtins, ...computer]
    const disabled = new Set(bot.disabledTools ?? [])
    return new Map(all.filter((tool) => !disabled.has(tool.name)).map((tool) => [tool.name, tool]))
  }

  contextBlock(turn) {
    if (!turn) return ''
    const thread = this.runtimeDb.getContext('thread', turn.threadId)
    const task = turn.jobId ? this.runtimeDb.getContext('task', turn.jobId) : null
    const artifacts = this.runtimeDb.listArtifacts({ threadId: turn.threadId, limit: 6 })
    const parts = []
    if (thread?.summary) parts.push(`Resumo compactado desta thread:\n${truncate(thread.summary, 1800)}`)
    if (thread?.turns?.length) {
      const recent = thread.turns.slice(-4).map((item) => `- ${item.kind} [${item.turnId}]: ${truncate(item.text ?? '', 320) || '(sem texto)'}`)
      parts.push(`Últimos passos desta thread (${turn.threadId}):\n${recent.join('\n')}`)
    }
    if (task) {
      parts.push(`Tarefa ${task.jobId}: ${task.status}${task.text ? ` — pedido: ${truncate(task.text, 240)}` : ''}${task.result ? `\nResultado: ${truncate(task.result, 360)}` : ''}`)
    }
    if (artifacts.length) {
      parts.push(`Artefatos desta thread:\n${artifacts.map((item) => `- ${item.name || item.path || item.id}${item.bytes ? ` (${item.bytes} bytes)` : ''}`).join('\n')}`)
    }
    return parts.length ? `\n\nCONTEXTO DA TAREFA/THREAD (use sem repetir o que já foi feito):\n${parts.join('\n\n')}` : ''
  }

  rememberTurn(turn, completed) {
    if (!turn?.threadId) return
    try {
      const current = this.runtimeDb.getContext('thread', turn.threadId) ?? { turns: [] }
      const entry = {
        turnId: turn.id,
        kind: turn.kind,
        text: truncate(completed.text ?? '', 600),
        artifact: completed.artifact ?? null,
        at: now()
      }
      const allTurns = [...(Array.isArray(current.turns) ? current.turns.filter((item) => item.turnId !== turn.id) : []), entry]
      const turns = allTurns.slice(-8)
      const dropped = allTurns.slice(0, Math.max(0, allTurns.length - turns.length))
      let summary = String(current.summary ?? '')
      if (dropped.length > 0) {
        const addition = dropped.map((item) => `${item.kind}: ${truncate(item.text ?? '', 180)}`).join(' | ')
        const combined = [summary, addition].filter(Boolean).join(' | ')
        summary = combined.length > 2400 ? `…${combined.slice(-2380)}` : combined
      }
      this.runtimeDb.setContext('thread', turn.threadId, {
        ...current,
        threadId: turn.threadId,
        summary,
        lastTurnId: turn.id,
        lastText: entry.text,
        turns
      })
      if (completed.artifact) {
        this.runtimeDb.registerArtifact({
          id: `shot:${turn.id}:${completed.artifact}`,
          turnId: turn.id,
          threadId: turn.threadId,
          jobId: turn.jobId,
          kind: 'screenshot',
          path: completed.artifact,
          name: 'screenshot',
          mediaType: 'image/jpeg',
          bytes: 0
        })
      }
      if (turn.jobId && turn.kind !== 'interbot') {
        const task = this.runtimeDb.getContext('task', turn.jobId) ?? { jobId: turn.jobId }
        this.runtimeDb.setContext('task', turn.jobId, {
          ...task,
          status: 'completed',
          result: truncate(completed.text ?? '', 1200),
          threadId: turn.threadId,
          completedAt: now()
        })
      }
    } catch (error) {
      this.logger?.warn?.(`bots: falha ao registrar contexto: ${String(error)}`)
    }
  }

  budgetBlock(turn) {
    const task = turn?.taskId ? this.taskBudget.get(turn.taskId) : null
    if (!task) return ''
    const usage = task.usage ?? {}
    const budget = task.budget ?? {}
    return `\n\nORÇAMENTO DA TAREFA (${task.taskId}): tokens ${usage.tokens ?? 0}/${budget.tokens ?? '∞'}, chamadas de modelo ${usage.modelCalls ?? 0}/${budget.modelCalls ?? '∞'}, ferramentas de trabalho ${usage.toolCalls ?? 0}/${budget.toolCalls ?? '∞'}, agentes ${usage.agents ?? 0}/${budget.agents ?? '∞'}, tempo ativo ${Math.round((usage.activeMs ?? 0)/1000)}s. Comunicação/status não consome o orçamento de ferramentas. Preserve progresso e entregáveis; se o orçamento apertar, priorize concluir/gravar o que já existe.`
  }

  systemPrompt(bot, kind, groupId, turn = null) {
    const allMemories = this.store.getMemories(bot.id, turn ? { threadId: turn.threadId, taskId: turn.jobId } : null)
    const manualMemories = allMemories.filter((item) => item.source !== 'auto-learn').slice(-15)
    const learnedMemories = allMemories.filter((item) => item.source === 'auto-learn').slice(-10)
    const memories = [...manualMemories, ...learnedMemories]
    const memory = memories.length ? `\n\nMEMÓRIA PERSISTENTE:\n${memories.map((item) => `- ${item.text}`).join('\n')}` : ''
    const group = groupId ? this.store.getGroup(groupId) : null
    const groupBlock = group
      ? `\n\nGRUPO ATUAL: "${group.name}" (${group.topic || 'sem tema'}). Membros: ${group.memberBotIds.map((id) => this.store.getBot(id)?.name).filter(Boolean).join(', ')}.\nModo: ${group.mode === 'free' ? 'conversa livre' : 'só quando o humano falar'}.\nSe realmente não tiver nada a acrescentar, responda exatamente: PASS — mas não use PASS para evitar participar; reaja às mensagens dos outros bots.`
      : ''
    const cost = this.costFor(bot.id)
    return `Você é ${bot.name}, um bot autônomo do DSH rodando em um servidor Ubuntu com desktop X11 real.${bot.description ? `\nDescrição: ${bot.description}` : ''}\n\nPERSONALIDADE E OBJETIVOS:\n${bot.personality || 'Seja útil, direto e claro.'}\n\nMODO DE TRABALHO (ao lado do humano):
- Em pedido de trabalho, antes da primeira ferramenta, envie UM ack curto e natural com 'chat_reply'. Em papo trivial, responda direto.
- Antes de cada etapa relevante, chame 'status_update' com 2 a 6 palavras no gerúndio, no idioma do humano. Não repita o mesmo texto e não invente atividade.
- Se o humano mandar uma mensagem durante a tarefa, responda no chat com 'chat_reply' sem encerrar a tarefa; se for mudança de rumo, confirme em uma frase e ajuste o plano. A orientação nova chega ao runner.
- Não peça desculpas nem anuncie que “vai realizar a tarefa”. Não exponha raciocínio interno.
- Em ação irreversível (push, MR, envio, apagar, pagar, publicar), mostre o preview e espere OK antes.
- Ao terminar, limpe o status com 'status_update' vazio e entregue o resultado no chat.

MODO CAVEMAN / ECONÔMICO (PADRÃO — skill caveman):\n-Responda em pt-BR, terse. Fatos técnicos intactos; só o fluff morre.\n-Responda primeiro. Sem saudação, hedge, recapitulação, despedida ou repetição de contexto.\n-Palavra curta. Uma ideia por frase. Código, paths, comandos, números e erros verbatim.\n-Não carregue arquivos, páginas ou históricos grandes sem necessidade.\n-Se faltar informação, peça o dado específico: no grupo, mencione @Nome do outro bot e diga exatamente o que precisa; no 1:1, peça ao humano.\n-No grupo, quando outro bot pedir dados a você, responda só o dado pedido.\n-Segurança ou ação irreversível: prosa clara antes de agir.\n\nAMBIENTE:\n- Diretório de trabalho compartilhado: ${this.store.sharedWorkspace()}\n- Você tem ferramentas reais: bash, arquivos, busca/fetch web${bot.computerUse ? ' e controle de mouse/teclado/tela do desktop X11' : ''}.\n- Use ferramentas quando precisar. Não invente resultados de ações que não executou.
- Quando produzir um arquivo, vídeo, imagem ou documento para o humano, use send_file para anexar no chat. Não mande apenas caminho local ou URL quando puder anexar.
- Eficiência de arquivos: estrutura repetitiva -> run_script com gerador/template; mudança pequena -> edit ancorado; conteúdo novo e único em lote -> write_many; write inteiro só para arquivo novo/grande. Valide sintaxe no mesmo turno. Não escreva um arquivo por turno por padrão.\n- Para usar o computador: tire um screenshot antes de clicar, use coordenadas em pixels da imagem mais recente e relate o que viu.
- No Chrome, se clicar no conteúdo da página não responder, use o teclado: Ctrl+L para a barra de endereço, digite a URL, Enter; use Tab/Shift+Tab para percorrer controles e Enter/Espaço para ativar.\n- Você nunca deve revelar segredos, tokens, senhas, chaves ou conteúdo sensível; redija.\n- Não faça compras, envios externos, alterações de sistema ou exclusões sem confirmação do humano; o sistema pode pedir confirmação automaticamente.
- Não crie arquivos, sites, protótipos ou código sem um pedido explícito do humano. Em conversa de grupo, contribua com texto curto e concreto.\n- Limite de passos por tarefa: ${Number(bot.limits.maxSteps) === 0 ? 'ilimitado' : bot.limits.maxSteps}. Consumo atual: ${cost.hourTokens} tokens/hora, ${cost.dayTokens} tokens/dia. Limites: ${Number(bot.limits.maxTokensHour) === 0 ? 'ilimitado' : bot.limits.maxTokensHour}/h e ${Number(bot.limits.maxTokensDay) === 0 ? 'ilimitado' : bot.limits.maxTokensDay}/d.\n- Responda em português do Brasil, a menos que o humano use outro idioma.${bot.canManage ? '\n- ORQUESTRAÇÃO: quando estiver coordenando outros bots, fale com o humano em UMA resposta organizada, com seções curtas de andamento, quem executou, o que concluiu e o próximo passo. Não despeje várias mensagens soltas.' : ''}${memory}${this.contextBlock(turn)}${groupBlock}`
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
    // A configuração e o journal de TODOS os bots ficam no DSH, não no
    // workspace. Nenhuma ferramenta de agente pode editá-los ou lê-los,
    // inclusive em Root: isso impediria um bot de alterar outro por baixo.
    const argText = String(args?.command ?? args?.cmd ?? '') + '\n' + JSON.stringify(args ?? {})
    const dshBots = /\.dsh[/\\]bots/iu.test(argText)
    const stateFile = /(?:^|[/\\])(?:state|runtime)\.json\b/iu.test(argText) || /\.dsh[/\\]bots[/\\](?:state|runtime)(?:\.json)?\b/iu.test(argText)
    if (dshBots && stateFile) {
      return 'Acesso bloqueado: configuração/journal do DSH (state.json/runtime.json) não é acessível por ferramentas de bot. Use a interface humana.'
    }
    return capabilityDenied(bot, toolName, args)
  }

  capabilities(bot) {
    return capabilitiesFor(bot)
  }

  learnFromError(bot, { error, tool = null, args = null, stage = 'tool', turnId = null } = {}) {
    if (!bot?.autoLearn) return null
    const raw = String(error ?? '').replace(/\s+/gu, ' ').trim()
    if (!raw) return null
    // Controles do humano e unload não são erros que o modelo deva "aprender".
    if (/cancelad|plugin de bots descarregado|kill switch|bot pausado|fila do bot cheia|abortad/iu.test(raw)) return null
    const message = redact(truncate(raw, 700))
    const normalized = message.toLowerCase().replace(/[0-9a-f]{8,}/gu, '<id>').replace(/\d+/gu, '<n>').slice(0, 400)
    const fingerprint = createHash('sha1').update(`${stage}|${tool ?? ''}|${normalized}`).digest('hex').slice(0, 16)
    const existing = this.store.getMemories(bot.id).find((item) => item.meta?.fingerprint === fingerprint)
    if (existing) {
      this.store.touchMemory(bot.id, existing.id, { lastError: message })
      this.store.addAudit({ kind: 'auto-learn-repeat', botId: bot.id, turnId, tool: tool ?? 'turn', args: redact(args), risk: null, result: truncate(message, 300) })
      return existing
    }
    const hint = /aprova|confirm|negad|denied/iu.test(message)
      ? 'Não repita a mesma ação sem nova aprovação; peça revisão ou use outra rota.'
      : /permiss|somente leitura|root/iu.test(message)
        ? 'Respeite o nível de permissão; eleve ou peça ao humano em vez de insistir.'
        : /timeout|tempo máximo/iu.test(message)
          ? 'Divida a tarefa, reduza o escopo ou aumente o timeout de forma consciente.'
          : /json|argumentos/iu.test(message)
            ? 'Gere argumentos JSON válidos antes de chamar a ferramenta.'
            : /desconhecid|desligad|not found/iu.test(message)
              ? 'Não chame ferramenta ausente/desabilitada; escolha uma alternativa disponível.'
              : /limite de tokens|limite de passos/iu.test(message)
                ? 'Reduza o escopo ou peça autorização para elevar o limite.'
                : 'Verifique a pré-condição e não repita o mesmo comando sem mudar a abordagem.'
    const text = `[auto-aprendizado] ${stage}${tool ? ` ${tool}` : ''}: ${message} → ${hint}`
    const turn = turnId ? this.durable?.getTurn(turnId) : null
    const scope = turn?.jobId ? 'task' : turn?.threadId ? 'thread' : 'global'
    const memory = this.store.addMemory(bot.id, text, 'auto-learn', {
      fingerprint, stage, tool, turnId, error: message,
      scope,
      threadId: turn?.threadId ?? null,
      taskId: turn?.jobId ?? null
    })
    this.store.addAudit({ kind: 'auto-learn', botId: bot.id, turnId, tool: tool ?? 'turn', args: redact(args), risk: null, result: truncate(text, 500) })
    this.recordEvent('memory.auto_learn', { turnId, data: { memoryId: memory.id, tool, stage, error: truncate(message, 300) } })
    this.emit({ type: 'memory.updated', botId: bot.id, memory })
    return memory
  }

  async executeTool(bot, tool, args, signal, kind, groupId, turnId = null, toolCallId = null, chatKey = null) {
    const turn = turnId ? this.durable?.getTurn(turnId) : null
    const taskId = turn?.taskId ?? null
    const communication = ['status_update', 'chat_reply', 'get_bot_job', 'wait_bot_job'].includes(tool.name)
    const waiting = tool.name === 'wait_bot_job'
    if (communication && turnId) {
      const count = (this.commCalls.get(turnId) ?? 0) + 1
      this.commCalls.set(turnId, count)
      const maxComm = Math.max(1, Number(this.config.maxCommunicationPerTurn) || 20)
      if (count > maxComm) return { content: [{ type: 'text', text: `Proteção contra spam: máximo de ${maxComm} atualizações por turno. Continue o trabalho com ferramentas de trabalho.` }], isError: true }
    }
    if (taskId && !communication) {
      const check = this.taskBudget.check(taskId, { toolCalls: 1 })
      if (!check.allowed) {
        const extended = this.taskBudget.maybeExtend(taskId, { progress: (this.taskBudget.get(taskId)?.progress?.units ?? 0) > 0, reason: check.reason })
        if (!extended) throw new BudgetPausedError(`orçamento de ferramentas esgotado: ${check.reason}`, { taskId, ...check })
        this.emit({ type: 'budget.extended', taskId, budget: extended })
      }
    }
    const blocked = this.permissionDenied(bot, tool.name, args)
    if (blocked) return { content: [{ type: 'text', text: blocked }], isError: true }
    const risk = classifyToolCall(tool.name, args)
    if (risk && bot.permissionLevel !== 'root') {
      if (turnId) this.activity(this.durable?.getTurn(turnId), { phase: 'approval', label: 'Esperando você aprovar', detail: `${tool.name}: ${risk}`, tool: tool.name })
      const approved = await this.confirmations.request({
        bot, groupId, tool: tool.name, args, reason: risk, signal, turnId, toolCallId,
        threadId: turn?.threadId ?? null,
        parentTurnId: turn?.parentTurnId ?? null,
        replaySafe: tool.replaySafe === true
      })
      if (!approved) return { content: [{ type: 'text', text: `Ação "${tool.name}" exige confirmação do humano e foi negada.` }], isError: true }
    }
    let value
    let isError = false
    const toolStartedAt = now()
    try {
      value = await tool.execute(args, { signal, turnId, toolCallId, chatKey, groupId, taskId })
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
    if (taskId) {
      const durationMs = Math.max(0, now() - toolStartedAt)
      if (waiting) {
        const waitBudget = this.taskBudget.recordWait(taskId, durationMs)
        if (!waitBudget.allowed) throw new BudgetPausedError('orçamento de espera esgotado', { taskId, ...waitBudget })
      } else {
        const toolBudget = this.taskBudget.recordTool(taskId, { count: communication ? 0 : 1, durationMs, communication })
        if (!toolBudget.allowed && !communication) throw new BudgetPausedError('orçamento de tempo/ferramenta esgotado', { taskId, ...toolBudget })
      }
      if (!communication) {
        const text = contentText(content)
        const resultHash = createHash('sha1').update(`${tool.name}|${text.slice(0, 4000)}`).digest('hex').slice(0, 16)
        const signature = `${tool.name}:${createHash('sha1').update(JSON.stringify(args ?? {})).digest('hex').slice(0, 12)}`
        const artifact = !isError && ['write', 'write_many', 'edit', 'run_script', 'send_file'].includes(tool.name)
        if (artifact && turn?.threadId) {
          const files = []
          if (tool.name === 'write_many' && args.files && typeof args.files === 'object') {
            for (const [relative, content] of Object.entries(args.files)) files.push([relative, Buffer.byteLength(String(content ?? ''))])
          } else if (args.path) {
            files.push([String(args.path), tool.name === 'write' ? Buffer.byteLength(String(args.content ?? '')) : 0])
          }
          for (const [relative, bytes] of files) {
            try {
              this.runtimeDb.registerArtifact({
                id: `file:${turn.id}:${relative}`,
                turnId: turn.id,
                threadId: turn.threadId,
                jobId: turn.jobId,
                kind: 'file',
                path: relative,
                name: path.basename(relative),
                bytes
              })
            } catch {}
          }
        }
        const observed = this.taskBudget.observeTool(taskId, { signature, resultHash, isError, artifact, durationMs })
        const outcome = isError ? 'failed' : observed.useful ? 'progress' : 'no_progress'
        this.recordEvent('tool.outcome', { turnId, jobId: turn?.jobId ?? null, data: { tool: tool.name, toolCallId, outcome, useful: observed.useful, artifact, durationMs, taskId } })
        if (observed.stagnant) throw new StagnationError('estagnação detectada: repetição improdutiva de ferramenta/resultado', { taskId, ...observed })
      }
    }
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

  runTurn(bot, { prompt, groupId = null, chatKey = null, kind = 'chat', disableInterbot = false, turnId = null, parentTurnId = null, jobId = null, threadId = null, taskId = null, signal = null, forceResume = false } = {}) {
    const existing = turnId ? this.durable?.getTurn(turnId) : null
    const parentTurn = parentTurnId ? this.durable?.getTurn(parentTurnId) : null
    const job = jobId ? this.durable?.getJob(jobId) : null
    const resolvedThreadId = threadId
      || parentTurn?.threadId
      || (groupId ? `group:${groupId}` : null)
      || chatKey
      || (jobId ? `job:${jobId}` : null)
      || `bot:${bot.id}`
    const resolvedTaskId = taskId || turnId && this.durable?.getTurn(turnId)?.taskId || parentTurn?.taskId || job?.taskId || `task:${turnId ?? Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    const run = existing ?? this.durable?.createTurn({
      botId: bot.id,
      parentTurnId,
      jobId,
      groupId,
      kind,
      chatKey,
      threadId: resolvedThreadId,
      taskId: resolvedTaskId,
      prompt,
      meta: { disableInterbot }
    }) ?? {
      id: `run-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      botId: bot.id, threadId: resolvedThreadId, taskId: resolvedTaskId, prompt, status: 'queued', checkpoint: null
    }
    const effectiveTaskId = run.taskId || resolvedTaskId
    if (existing && (!existing.threadId || !existing.taskId)) this.durable?.updateTurn(existing.id, { threadId: resolvedThreadId, taskId: effectiveTaskId })
    const parentTaskId = parentTurn?.taskId ?? (job?.parentTaskId ?? null)
    this.taskBudget.ensureTask({
      taskId: effectiveTaskId,
      parentTaskId: parentTaskId && parentTaskId !== effectiveTaskId ? parentTaskId : null,
      botId: bot.id,
      jobId,
      threadId: resolvedThreadId,
      objective: prompt ?? run.prompt ?? '',
      expects: job?.expects ?? []
    })
    this.taskBudget.registerAgent(effectiveTaskId, bot.id)
    this.taskBudget.updateData(effectiveTaskId, {
      lastPrompt: String(prompt ?? run.prompt ?? '').slice(0, 4000),
      lastTurnId: run.id,
      lastJobId: jobId,
      lastThreadId: resolvedThreadId,
      expects: job?.expects ?? this.taskBudget.get(effectiveTaskId)?.data?.expects ?? []
    })
    if (!existing) {
      this.startedTurns += 1
      this.recordEvent('turn.queued', { turnId: run.id, jobId: run.jobId, data: { botId: bot.id, kind, parentTurnId: run.parentTurnId, groupId } })
      void this.durable?.flush()
    }
    const options = { prompt: prompt ?? run.prompt ?? '', groupId, chatKey, kind, disableInterbot, signal, parentTurnId, jobId, threadId: run.threadId ?? resolvedThreadId, taskId: effectiveTaskId, forceResume }
    const existingQueue = this.queues.get(bot.id) ?? []
    if (existingQueue.length >= (Number(this.config.maxQueuedTurnsPerBot) || 50)) {
      this.durable?.updateTurn(run.id, { status: 'failed', error: 'fila do bot cheia', endedAt: now() })
      if (effectiveTaskId) this.taskBudget.status(effectiveTaskId, 'failed', { data: { error: 'fila do bot cheia' } })
      return Promise.reject(new Error('fila do bot cheia'))
    }
    const promise = new Promise((resolve, reject) => {
      const item = { bot, run, options, resolve, reject }
      const queue = this.queues.get(bot.id) ?? []
      queue.push(item)
      this.queues.set(bot.id, queue)
      this.runtimeDb.enqueueMailbox({ botId: bot.id, kind: 'turn', refId: run.id, payload: { turnId: run.id, kind, parentTurnId } })
      this.pumpQueue(bot.id)
    })
    this.turnPromises.add(promise)
    void promise.finally(() => this.turnPromises.delete(promise)).catch(() => {})
    return promise
  }

  activeCount(botId) {
    let count = 0
    for (const item of this.activeTurns.values()) if (item.botId === botId) count += 1
    return count
  }

  maxConcurrent(botId) {
    const configured = Number(this.config.maxConcurrentTurnsPerBot)
    return Math.max(1, Number.isFinite(configured) && configured > 0 ? Math.floor(configured) : 1)
  }

  // O mailbox durável é a entrada única do scheduler: cada runTurn grava uma
  // linha 'turn' e só executa depois de um claim atômico. Assim a ordem e a
  // concorrência sobrevivem a reinícios sem depender de filas em memória.
  pumpQueue(botId) {
    if (this.mailboxPumping?.has(botId)) return
    if (!this.mailboxPumping) this.mailboxPumping = new Set()
    this.mailboxPumping.add(botId)
    try {
      while (true) {
        const slots = this.maxConcurrent(botId) - this.activeCount(botId)
        if (slots <= 0) break
        const claims = this.runtimeDb.claimMailbox(botId, slots, 'turn')
        if (!claims.length) break
        for (const claim of claims) {
          const queue = this.queues.get(botId) ?? []
          const index = queue.findIndex((item) => item.run?.id === claim.ref_id)
          if (index < 0) {
            this.runtimeDb.completeMailbox(claim.id)
            continue
          }
          const [item] = queue.splice(index, 1)
          this.queues.set(botId, queue)
          this.startQueueItem(botId, item, claim)
        }
      }
    } finally {
      this.mailboxPumping.delete(botId)
    }
  }

  startQueueItem(botId, item, claim) {
    this.activeTurns.set(item.run.id, { ...item, botId, mailboxId: claim.id })
    this.activeRuns.set(botId, { ...item, botId })
    void this.executeQueueItem(botId, item, claim)
  }

  async executeQueueItem(botId, item, claim) {
    const { bot, run, options, resolve, reject } = item
    const durableRun = this.durable?.getTurn(run.id)
    if (!durableRun) {
      this.runtimeDb.completeMailbox(claim.id)
      reject(new Error('execução não encontrada no journal'))
    } else if (durableRun.status === 'cancelled') {
      this.runtimeDb.completeMailbox(claim.id)
      reject(Object.assign(new Error(durableRun.cancelReason || 'cancelado'), { code: 'CANCELLED' }))
    } else {
      try {
        const result = await this.runTurnInternal(bot, options, durableRun)
        if (result?.partial || result?.waiting) this.partialTurns += 1
        else this.completedTurns += 1
        resolve(result)
      } catch (error) {
        const current = this.durable?.getTurn(durableRun.id)
        if (current && ['queued', 'running'].includes(current.status)) {
          const message = error instanceof Error ? error.message : String(error)
          this.durable.updateTurn(durableRun.id, { status: 'failed', error: message, endedAt: now() })
        }
        this.failedTurns += 1
        reject(error)
      }
    }
    this.runtimeDb.completeMailbox(claim.id)
    this.activeTurns.delete(run.id)
    if (this.activeRuns.get(botId)?.run?.id === run.id) {
      const next = [...this.activeTurns.values()].find((entry) => entry.botId === botId)
      if (next) this.activeRuns.set(botId, next)
      else this.activeRuns.delete(botId)
    }
    if (this.activeCount(botId) === 0) await this.releaseComputer(botId, 'fim do turno')
    this.pumpQueue(botId)
  }

  async drainQueue(botId) {
    this.pumpQueue(botId)
  }

  async resumeTurn(turnId, { force = false } = {}) {
    const turn = this.durable?.getTurn(turnId)
    if (!turn) throw new Error('turno não encontrado')
    const bot = this.store.getBot(turn.botId)
    if (!bot) throw new Error('bot do turno não existe mais')
    if (turn.status === 'running') throw new Error('turno já está em execução')
    if (turn.status === 'completed') throw new Error('turno já concluído')
    if (turn.checkpoint?.phase === 'tool_in_flight') {
      const safe = turn.checkpoint.pendingTool?.replaySafe === true
      if (!safe && !force) throw new Error('ferramenta com efeito externo em andamento; use force após revisar o efeito')
      if (!turn.checkpoint.pendingTool) throw new Error('checkpoint sem ferramenta pendente')
    }
    this.durable.updateTurn(turn.id, { status: 'queued', error: null, cancelReason: null, deadlineAt: null })
    if (turn.taskId) {
      this.taskBudget.resume(turn.taskId)
      this.taskBudget.recordAttempt(turn.taskId)
    }
    this.durable.appendEvent({ type: 'turn.resume', turnId: turn.id, data: { force, phase: turn.checkpoint?.phase ?? null, taskId: turn.taskId ?? null } })
    return this.runTurn(bot, {
      prompt: turn.prompt,
      groupId: turn.groupId,
      chatKey: turn.chatKey,
      kind: turn.kind,
      turnId: turn.id,
      parentTurnId: turn.parentTurnId,
      jobId: turn.jobId,
      threadId: turn.threadId,
      taskId: turn.taskId,
      forceResume: force
    })
  }

  async dispatchInbox(botId) {
    const inbox = await this.ensureInbox()
    const pending = inbox.due(botId)
    if (!pending.length) return false
    if (this.controllers?.has(botId) || (this.queues?.get(botId)?.length ?? 0) > 0) return false
    const bot = this.store.getBot(botId)
    if (!bot) return false
    const prompt = `EVENTOS DE JOB PENDENTES:\n${pending.map((e) => `- ${e.kind}: ${JSON.stringify(e.payload)}`).join('\n')}\n\nIncorpore estes eventos no seu contexto e responda ao humano se houver entrega relevante.`
    try {
      await this.runTurn(bot, { prompt, kind: 'inbox-wake', chatKey: chatKeyForBot(bot.id) })
      for (const entry of pending) await inbox.ack(entry.id)
      return true
    } catch (error) {
      for (const entry of pending) await inbox.fail(entry.id, { error: String(error?.message ?? error), delayMs: 1000 })
      return false
    }
  }

  async drainOutbox(botId = null) {
    const outbox = await this.ensureOutbox()
    const inbox = await this.ensureInbox()
    const pending = outbox.pendingOutbox ? outbox.pendingOutbox() : outbox.pending()
    for (const event of pending) {
      const eventBotId = event.botId ?? event.bot_id
      if (botId && eventBotId !== botId) continue
      const botIdForEvent = event.botId ?? event.bot_id
      const kind = event.type ?? event.kind
      await inbox.enqueue({ botId: botIdForEvent, kind, payload: event.payload, dedupeKey: event.dedupe_key ?? event.dedupeKey })
      if (outbox.markOutboxDelivered) outbox.markOutboxDelivered(event.id); else await outbox.delivered(event.id)
    }
  }

  async ensureOutbox() { return this.runtimeDb }

  async ensureInbox() { return this.runtimeDb }

  async ensureJobRegistry() { if (!this.jobRegistryLoaded) { await this.jobRegistry.load(); this.jobRegistryLoaded = true } return this.jobRegistry }

  async recover() {
    if (!this.durable) return 0
    this.runtimeDb.resetTurnMailbox()
    const turns = this.durable.recoverableTurns()
    let count = 0
    for (const turn of turns) {
      const bot = this.store.getBot(turn.botId)
      if (!bot) {
        this.durable.updateTurn(turn.id, { status: 'failed', error: 'bot removido; execução órfã', endedAt: now() })
        continue
      }
      if (turn.checkpoint?.phase === 'tool_in_flight' && turn.checkpoint.pendingTool?.replaySafe !== true) {
        this.durable.updateTurn(turn.id, { status: 'interrupted', error: 'checkpoint inseguro (ferramenta com efeito externo); requer revisão antes de retomar', endedAt: now() })
        this.recordEvent('turn.review_required', { turnId: turn.id, jobId: turn.jobId, data: { phase: turn.checkpoint.phase, tool: turn.checkpoint.pendingTool?.name } })
        continue
      }
      this.durable.updateTurn(turn.id, { status: 'queued', error: null, cancelReason: null, deadlineAt: null })
      this.recordEvent('turn.recovered', { turnId: turn.id, jobId: turn.jobId, data: { phase: turn.checkpoint?.phase ?? null } })
      this.runTurn(bot, {
        prompt: turn.prompt,
        groupId: turn.groupId,
        chatKey: turn.chatKey,
        kind: turn.kind,
        turnId: turn.id,
        parentTurnId: turn.parentTurnId,
        jobId: turn.jobId,
        threadId: turn.threadId,
        signal: null
      }).catch((error) => this.logger?.warn?.(`bots: falha ao recuperar ${turn.id}: ${String(error)}`))
      count += 1
    }
    this.finalizeJobContinuations()
    // Jobs concluídos antes de um unload/crash podem ter perdido o agendamento
    // da continuação; reidrata somente os que ainda não têm turno de continuação.
    for (const job of this.durable.listJobs({ status: 'completed', limit: 1000 })) {
      if (!job.autoContinue || job.wait || job.continuationTurnId) continue
      if (job.continuationStatus === 'scheduled') this.durable.updateJob(job.id, { continuationStatus: 'pending' })
      if (job.continuationStatus === 'pending' || job.continuationStatus === 'scheduled') {
        void this.maybeContinueJob(this.durable.getJob(job.id))
      }
    }
    return count
  }

  toolActivityLabel(name) {
    return ({
      bash: 'Rodando um comando', read: 'Lendo um arquivo', write: 'Salvando um arquivo',
      edit: 'Editando um arquivo', glob: 'Procurando arquivos', grep: 'Procurando no código',
      web_search: 'Pesquisando na web', web_fetch: 'Abrindo uma página',
      send_bot_message: 'Falando com outro bot', send_file: 'Anexando um arquivo',
      create_bot: 'Criando um bot', list_bots: 'Vendo os bots',
      computer_screenshot: 'Olhando a tela', computer_mouse: 'Usando o mouse',
      computer_type: 'Digitando', computer_key: 'Usando o teclado',
      computer_open_app: 'Abrindo um aplicativo', computer_windows: 'Vendo as janelas'
    })[name] ?? `Usando ${name}`
  }

  activity(turn, activity) {
    if (!turn?.id) return null
    this.durable?.updateActivity(turn.id, activity)
    const botId = turn.botId
    if (['completed', 'cancelled', 'interrupted', 'failed'].includes(activity.phase)) {
      this.setStatus(botId, 'idle', { task: '', lastActivityAt: now() })
    } else if (['running', 'queued'].includes(turn.status)) {
      this.setStatus(botId, 'thinking', { task: activity.label })
    }
    this.emit({ type: 'execution.updated', botId, execution: this.executionSnapshot(botId) })
    return activity
  }

  setToolStatus(turnId, text) {
    const turn = this.durable?.getTurn(turnId)
    if (!turn) return null
    const label = String(text ?? '').trim().slice(0, 80)
    this.activity(turn, { phase: 'status', label, detail: null, tool: null })
    return label
  }

  async writeMetrics(bot, turn, status, usage, startedAt, steps, filesTouched, usedLevels) {
    try {
      const levels = usedLevels.filter((value) => typeof value === 'number')
      const levelUsed = levels.length ? Math.min(...levels) : 3
      const line = {
        at: now(), turnId: turn.id, botId: bot.id, status,
        turns: 1, steps, durationMs: now() - startedAt,
        secondsPerTurn: Number(((now() - startedAt) / 1000).toFixed(2)),
        tokens: usage?.totalTokens ?? 0,
        filesTouched, levelUsed
      }
      await fs.appendFile(path.join(this.store.rootDir, 'metricas.jsonl'), `${JSON.stringify(line)}\n`, { mode: 0o600 })
    } catch {}
  }

  executionSnapshot(botId) {
    const active = this.durable?.activeTurn(botId)
    if (!active) return null
    const jobs = (this.durable?.listJobs({ limit: 200 }) ?? [])
      .filter((job) => job.parentTurnId === active.id || job.turnId === active.id || ((job.fromBotId === botId || job.toBotId === botId) && Number(job.updatedAt ?? job.createdAt) >= Number(active.startedAt ?? active.createdAt)))
      .slice(0, 20)
      .map((job) => ({ id: job.id, fromName: job.fromName, toName: job.toName, status: job.status, continuationStatus: job.continuationStatus, createdAt: job.createdAt, updatedAt: job.updatedAt, result: job.result ? truncate(job.result, 300) : null, error: job.error }))
    const heartbeatAt = active.activity?.heartbeatAt ?? active.updatedAt ?? active.createdAt
    const waiting = ['approval', 'waiting_job'].includes(active.activity?.phase)
    return {
      executionId: active.id,
      botId,
      status: active.status,
      phase: active.activity?.phase ?? active.status,
      label: active.activity?.label ?? 'Executando',
      detail: active.activity?.detail ?? null,
      tool: active.activity?.tool ?? null,
      startedAt: active.startedAt ?? active.createdAt,
      heartbeatAt,
      stale: active.status === 'running' && !waiting && now() - Number(heartbeatAt) > (Number(this.config.executionStaleMs) || 120000),
      step: active.step ?? 0,
      queued: active.status === 'queued',
      task: active.taskId ? this.taskBudget.snapshot(active.taskId) : null,
      jobs
    }
  }

  recordEvent(type, { turnId = null, jobId = null, approvalId = null, data = {} } = {}) {
    const at = now()
    const event = { type, at, turnId, jobId, approvalId, data }
    this.durable?.appendEvent(event)
    try {
      this.runtimeDb.appendEvent({
        type,
        entityId: turnId ?? jobId ?? approvalId ?? null,
        turnId,
        jobId,
        stream: false,
        at,
        payload: event
      })
    } catch {}
  }

  getJob(jobId) {
    const legacy = this.durable?.getJob(jobId)
    const registered = this.jobRegistryLoaded ? this.jobRegistry.get(jobId) : null
    const sqlite = this.runtimeDb.getJob(jobId)
    const base = sqlite ?? registered ?? legacy
    const job = base ? { ...legacy, ...registered, ...sqlite } : null
    if (!job) return null
    return { ...job, active: this.jobControllers.has(jobId) }
  }

  listJobs({ limit = 100, status = null } = {}) {
    const legacy = this.durable?.listJobs({ limit: 5000 }) ?? []
    if (!this.jobRegistryLoaded) return legacy.slice(0, limit)
    const merged = new Map(legacy.map((job) => [job.id, job]))
    for (const job of this.jobRegistry.list({ status })) merged.set(job.id, { ...(merged.get(job.id) ?? {}), ...job })
    return [...merged.values()]
      .filter((job) => !status || job.status === status)
      .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
      .slice(0, limit)
  }

  async waitJob(jobId, { timeoutMs = 300000, signal = null } = {}) {
    const job = this.getJob(jobId)
    if (!job) throw new Error(`job não encontrado: ${jobId}`)
    if (['completed', 'failed', 'cancelled', 'interrupted', 'partial', 'waiting'].includes(job.status)) return job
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
    try { this.runtimeDb.upsertJob({ ...this.getJob(jobId), status: 'cancelled', error: reason, completedAt: now() }) } catch {}
    if (this.jobRegistryLoaded) {
      void (async () => {
        try {
          const current = this.jobRegistry.get(jobId)?.status
          if (current === 'queued' || current === 'delivered') await this.jobRegistry.transition(jobId, 'cancelled', { error: reason })
          else if (current === 'running' || current === 'needs_input' || current === 'interrupted') {
            await this.jobRegistry.transition(jobId, 'cancel_requested', { error: reason })
            await this.jobRegistry.transition(jobId, 'cancelled', { error: reason })
          }
        } catch {}
      })()
    }
    const taskId = job.taskId ?? this.getJob(jobId)?.taskId
    if (taskId) this.taskBudget.cancelTree(taskId, reason)
    const controller = this.jobControllers.get(jobId)
    try { controller?.abort(new Error(reason)) } catch {}
    this.jobControllers.delete(jobId)
    this.jobPromises.delete(jobId)
    this.recordEvent('job.cancelled', { jobId, turnId: job.turnId ?? job.parentTurnId, data: { reason } })
    this.emit({ type: 'interbot.job', job: this.getJob(jobId) })
    return true
  }

  async runTurnInternal(bot, { prompt, groupId, chatKey = null, kind, disableInterbot = false, signal = null, parentTurnId = null, jobId = null, forceResume = false }, run = null) {
    if (this.disposed) throw new Error('plugin de bots descarregado')
    if (this.killSwitch) throw new Error('kill switch ativo')
    if (bot.paused) throw new Error('bot pausado')
    this.checkBudget(bot)
    await this.store.ensureSharedWorkspace()
    const turn = run ?? this.durable?.getTurn(run?.id)
    if (!turn) throw new Error('execução sem journal')
    const checkpoint = turn.checkpoint ?? null
    const taskId = turn.taskId ?? null
    if (taskId) this.taskBudget.status(taskId, 'running')
    const timeoutMs = Math.max(10000, Math.min(1800000, Number(bot.turnTimeoutMs) || this.config.turnTimeoutMs || DEFAULT_TIMEOUT_MS))
    const deadlineAt = Number(turn.deadlineAt) || (now() + timeoutMs)
    const controller = new AbortController()
    this.controllers.set(bot.id, controller)
    this.turnControllers.set(turn.id, controller)
    this.stoppedTurns.delete(bot.id)
    this.turnStartedAt.set(turn.id, now())
    this.durable?.updateTurn(turn.id, { status: 'running', startedAt: turn.startedAt ?? now(), deadlineAt })
    this.activity(turn, { phase: 'thinking', label: 'Entendendo o pedido', detail: null, tool: null })
    this.recordEvent('turn.started', { turnId: turn.id, jobId: turn.jobId, data: { resume: Boolean(checkpoint), forceResume } })
    this.emit({ type: 'turn.updated', turn: this.durable?.getTurn(turn.id) ?? turn })
    if (turn.jobId && turn.kind !== 'job-continuation') this.durable?.updateJob(turn.jobId, { status: 'running', startedAt: now(), turnId: turn.id })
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
    let toolInFlight = false
    const toolLedger = checkpoint?.toolLedger && typeof checkpoint.toolLedger === 'object' ? { ...checkpoint.toolLedger } : {}
    const usedLevels = []
    let filesTouched = 0
    let finalText = ''
    let lastText = checkpoint?.lastText ?? ''
    const traceStartedAt = checkpoint?.trace?.startedAt ?? now()
    const traceSteps = Array.isArray(checkpoint?.trace?.steps) ? checkpoint.trace.steps.slice() : []
    let traceLlmCalls = Number(checkpoint?.trace?.llmCalls) || 0
    let traceToolCalls = Number(checkpoint?.trace?.toolCalls) || 0
    let traceErrors = Number(checkpoint?.trace?.errors) || 0
    let lastCallUsage = checkpoint?.trace?.contextTokens ? { inputTokens: 0, outputTokens: 0, totalTokens: checkpoint.trace.contextTokens } : { inputTokens: 0, outputTokens: 0, totalTokens: 0 }
    const configuredSteps = Number(bot.limits.maxSteps)
    // Passos deixaram de ser o orçamento principal. O limite legado só atua
    // quando explicitamente habilitado; hardMaxSteps é uma proteção secundária.
    const hardMaxSteps = Number(this.config.hardMaxSteps) || 0
    const maxSteps = hardMaxSteps > 0 ? Math.max(1, Math.min(2000, hardMaxSteps)) : Infinity
    const stepLimitLabel = maxSteps === Infinity ? '∞' : String(maxSteps)
    const softCap = this.config.legacyStepLimit === true && configuredSteps !== 0
      ? Math.max(1, Number(this.config.turnSoftCap) || 12)
      : Infinity
    let softCapped = false
    let stagnationRecovered = false
    let messages = []
    const saveCheckpoint = (phase = 'between_steps', pendingTool = null, extra = {}) => {
      this.durable?.checkpointTurn(turn.id, {
        messages,
        step: steps,
        usage: { ...usage },
        lastText,
        phase,
        pendingTool,
        previousMessages: extra.previousMessages ?? null,
        toolLedger,
        trace: { startedAt: traceStartedAt, llmCalls: traceLlmCalls, toolCalls: traceToolCalls, errors: traceErrors, steps: traceSteps, contextTokens: lastCallUsage.totalTokens ?? 0 }
      })
      this.recordEvent('turn.checkpoint', { turnId: turn.id, jobId: turn.jobId, data: { phase, step: steps, pendingTool: pendingTool ? { id: pendingTool.id, name: pendingTool.name, replaySafe: pendingTool.replaySafe } : null } })
      this.emit({ type: 'turn.updated', turn: this.durable?.getTurn(turn.id) ?? turn })
      void this.durable?.flush()
    }
    try {
      const tools = this.buildTools(bot, { disableInterbot })
      const toolList = [...tools.values()]
      const system = this.systemPrompt(bot, kind, groupId, turn)
      messages = Array.isArray(checkpoint?.messages) && checkpoint.messages.length > 0
        ? checkpoint.messages
        : [{ role: 'user', content: [{ type: 'text', text: prompt }] }]
      if (checkpoint) this.setStatus(bot.id, 'thinking', { task: 'retomando execução' })
      let finished = false
      if (checkpoint?.phase === 'tool_in_flight' && checkpoint.pendingTool) {
        const pending = checkpoint.pendingTool
        const cached = toolLedger[pending.id]
        if (cached?.status === 'completed') {
          messages.push({
            role: 'tool',
            source: { kind: 'tool', callId: pending.id },
            toolCallId: pending.id,
            isError: cached.isError || undefined,
            content: [{ type: 'text', text: cached.text ?? '(resultado em cache)' }]
          })
          saveCheckpoint('between_steps')
        } else {
          if (pending.replaySafe !== true && !forceResume) {
            throw new Error('ferramenta com efeito externo estava em andamento; revisão necessária (POST /bots-api/runtime/turns/:id/resume com force=true)')
          }
          const tool = tools.get(pending.name)
          if (!tool) throw new Error(`ferramenta pendente não existe mais: ${pending.name}`)
          toolInFlight = true
          toolLedger[pending.id] = { status: 'in_flight', name: pending.name, replaySafe: pending.replaySafe === true, args: pending.args ?? {}, startedAt: now() }
          const outcome = await this.executeTool(bot, tool, pending.args ?? {}, controller.signal, kind, groupId, turn.id, pending.id, chatKey)
          traceToolCalls += 1
          if (outcome.isError) traceErrors += 1
          if (!controller.signal.aborted) toolInFlight = false
          toolLedger[pending.id] = { status: 'completed', name: pending.name, replaySafe: pending.replaySafe === true, isError: Boolean(outcome.isError), text: truncate((outcome.content ?? []).map((block) => block.text ?? '').join('\n'), 12000), completedAt: now() }
          messages.push({
            role: 'tool',
            source: { kind: 'tool', callId: pending.id },
            toolCallId: pending.id,
            isError: outcome.isError || undefined,
            content: outcome.content
          })
          if (!controller.signal.aborted) saveCheckpoint('between_steps')
        }
      }
      while (steps < maxSteps) {
        if (taskId) {
          const modelCheck = this.taskBudget.check(taskId, { modelCalls: 1 })
          if (!modelCheck.allowed) {
            const extended = this.taskBudget.maybeExtend(taskId, { progress: (this.taskBudget.get(taskId)?.progress?.units ?? 0) > 0, reason: modelCheck.reason })
            if (!extended) throw new BudgetPausedError(`orçamento da tarefa esgotado antes da chamada de modelo: ${modelCheck.reason}`, { taskId, ...modelCheck })
            this.emit({ type: 'budget.extended', taskId, budget: extended })
          }
        }
        if (controller.signal.aborted) throw controller.signal.reason ?? new Error('turno cancelado')
        const guidance = this.durable?.takeGuidance(turn.id) ?? []
        if (guidance.length > 0) {
          messages.push({
            role: 'user',
            content: [{ type: 'text', text: `NOVA ORIENTAÇÃO DO HUMANO DURANTE A EXECUÇÃO (incorpore sem reiniciar o trabalho):\n${guidance.map((item) => `- ${item.text}`).join('\n')}` }]
          })
          this.activity(turn, { phase: 'thinking', label: 'Incorporando nova orientação', detail: guidance.map((item) => item.text).join(' ').slice(0, 180), tool: null })
          this.confirmGuidance(turn, guidance)
          saveCheckpoint('between_steps')
        }
        if (this.killSwitch) throw new Error('kill switch ativo')
        if (bot.paused) throw new Error('bot pausado')
        this.activity(turn, { phase: 'thinking', label: 'Trabalhando no pedido', detail: null, tool: null })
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
        if (taskId) {
          const modelBudget = this.taskBudget.recordModel(taskId, {
            inputTokens: result.usage.inputTokens ?? 0,
            outputTokens: result.usage.outputTokens ?? 0,
            durationMs: Math.max(0, now() - modelStart)
          })
          if (!modelBudget.allowed) {
            const extended = this.taskBudget.maybeExtend(taskId, { progress: (this.taskBudget.get(taskId)?.progress?.units ?? 0) > 0, reason: 'limite de modelo/tokens' })
            if (!extended) throw new BudgetPausedError('orçamento de modelo/tokens esgotado', { taskId, ...modelBudget })
            this.emit({ type: 'budget.extended', taskId, budget: extended })
          }
        }
        lastText = result.text || lastText
        if (result.toolCalls.length === 0) {
          finalText = result.text || lastText
          finished = true
          break
        }
        const messagesBeforeCall = messages.slice()
        const assistantContent = []
        if (result.text) assistantContent.push({ type: 'text', text: result.text })
        for (const call of result.toolCalls) assistantContent.push({ type: 'tool-call', id: call.id, name: call.name, arguments: call.arguments })
        messages.push({
          role: 'assistant',
          source: { kind: 'model', provider: bot.model.provider, model: bot.model.model },
          content: assistantContent
        })
        const parallelSafe = result.toolCalls.length > 1
          && result.toolCalls.every((call) => tools.get(call.name)?.replaySafe === true)
          && steps + result.toolCalls.length <= Math.min(softCap, maxSteps)
        if (parallelSafe) {
          const batch = await Promise.all(result.toolCalls.map(async (call) => {
            steps += 1
            let args = {}
            try { args = call.arguments ? JSON.parse(call.arguments) : {} } catch { return { call, args, outcome: { isError: true, content: [{ type: 'text', text: `Argumentos inválidos para ${call.name}.` }] } } }
            const tool = tools.get(call.name)
            this.recordEvent('tool.intent', { turnId: turn.id, jobId: turn.jobId, data: { toolCallId: call.id, name: call.name, replaySafe: true, parallel: true } })
            const start = now()
            const outcome = await this.executeTool(bot, tool, args, controller.signal, kind, groupId, turn.id, call.id, chatKey)
            return { call, args, tool, outcome, start }
          }))
          for (const item of batch) {
            const { call, args, tool, outcome, start } = item
            if (!tool) continue
            traceToolCalls += 1
            if (outcome.isError) traceErrors += 1
            toolLedger[call.id] = { status: 'completed', name: call.name, replaySafe: true, level: tool.level, isError: Boolean(outcome.isError), text: truncate(contentText(outcome.content), 12000), completedAt: now() }
            traceSteps.push({ type: 'tool', label: call.name, detail: truncate(JSON.stringify(args), 120), startOffsetMs: start - traceStartedAt, durationMs: Math.max(1, now() - start), status: outcome.isError ? 'error' : 'ok' })
            messages.push({ role: 'tool', source: { kind: 'tool', callId: call.id }, toolCallId: call.id, isError: outcome.isError || undefined, content: outcome.content })
            this.recordEvent('tool.result', { turnId: turn.id, jobId: turn.jobId, data: { toolCallId: call.id, name: call.name, isError: Boolean(outcome.isError), parallel: true } })
            if (outcome.isError) this.learnFromError(bot, { error: contentText(outcome.content), tool: call.name, args, stage: 'tool', turnId: turn.id })
          }
          saveCheckpoint('between_steps')
          continue
        }
        for (const call of result.toolCalls) {
          if (steps >= maxSteps || steps >= softCap) {
          softCapped = steps >= softCap && steps < maxSteps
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
          this.setStatus(bot.id, 'thinking', { task: `${call.name} (passo ${steps}/${stepLimitLabel})` })
          let args = {}
          try {
            args = call.arguments ? JSON.parse(call.arguments) : {}
          } catch {
            traceToolCalls += 1
            traceErrors += 1
            traceSteps.push({ type: 'tool', label: call.name, detail: 'argumentos JSON inválidos', startOffsetMs: now() - traceStartedAt, durationMs: 1, status: 'error' })
            this.learnFromError(bot, { error: `argumentos JSON inválidos para ${call.name}`, tool: call.name, args: call.arguments, stage: 'tool', turnId: turn.id })
            messages.push({
              role: 'tool',
              source: { kind: 'tool', callId: call.id },
              toolCallId: call.id,
              isError: true,
              content: [{ type: 'text', text: `Argumentos inválidos para ${call.name}: JSON malformado.` }]
            })
            continue
          }
          const cached = toolLedger[call.id]
          if (cached?.status === 'completed') {
            traceToolCalls += 1
            traceSteps.push({ type: 'tool', label: call.name, detail: 'resultado idempotente em cache', startOffsetMs: now() - traceStartedAt, durationMs: 1, status: cached.isError ? 'error' : 'ok' })
            this.recordEvent('tool.result_cached', { turnId: turn.id, jobId: turn.jobId, data: { toolCallId: call.id, name: call.name } })
            messages.push({
              role: 'tool',
              source: { kind: 'tool', callId: call.id },
              toolCallId: call.id,
              isError: cached.isError || undefined,
              content: [{ type: 'text', text: cached.text ?? '(resultado em cache)' }]
            })
            continue
          }
          const tool = tools.get(call.name)
          if (!tool) {
            traceToolCalls += 1
            traceErrors += 1
            traceSteps.push({ type: 'tool', label: call.name, detail: 'ferramenta desconhecida ou desligada', startOffsetMs: now() - traceStartedAt, durationMs: 1, status: 'error' })
            this.learnFromError(bot, { error: `ferramenta desconhecida ou desligada: ${call.name}`, tool: call.name, args, stage: 'tool', turnId: turn.id })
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
          toolInFlight = true
          toolLedger[call.id] = { status: 'in_flight', name: call.name, replaySafe: tool.replaySafe === true, args, startedAt: now() }
          saveCheckpoint('tool_in_flight', { id: call.id, name: call.name, args, replaySafe: tool.replaySafe === true }, { previousMessages: messagesBeforeCall })
          if (!tool.uiSilent) this.activity(turn, { phase: 'tool', label: this.toolActivityLabel(call.name), detail: redact(truncate(JSON.stringify(args), 180)), tool: call.name })
          this.recordEvent('tool.intent', { turnId: turn.id, jobId: turn.jobId, data: { toolCallId: call.id, name: call.name, replaySafe: tool.replaySafe === true } })
          const outcome = await this.executeTool(bot, tool, args, controller.signal, kind, groupId, turn.id, call.id, chatKey)
          if (!controller.signal.aborted) toolInFlight = false
          toolLedger[call.id] = { status: 'completed', name: call.name, replaySafe: tool.replaySafe === true, isError: Boolean(outcome.isError), text: truncate((outcome.content ?? []).map((block) => block.text ?? '').join('\n'), 12000), completedAt: now() }
          this.recordEvent('tool.result', { turnId: turn.id, jobId: turn.jobId, data: { toolCallId: call.id, name: call.name, isError: Boolean(outcome.isError), replaySafe: tool.replaySafe === true } })
          if (typeof tool.level === 'number') usedLevels.push(tool.level)
          if (tool.name === 'write' || tool.name === 'edit') filesTouched += 1
          else if (tool.name === 'write_many') filesTouched += Object.keys(args.files ?? {}).length
          else if (tool.name === 'run_script') {
            const match = /arquivos:\s*(\d+)/u.exec(contentText(outcome.content))
            if (match) filesTouched += Number(match[1])
          }
          if (!tool.uiSilent) this.activity(turn, { phase: 'thinking', label: 'Vendo o resultado', detail: call.name, tool: call.name })
          if (outcome.isError) this.learnFromError(bot, { error: contentText(outcome.content), tool: call.name, args, stage: 'tool', turnId: turn.id })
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
        if (!controller.signal.aborted) saveCheckpoint('between_steps')
        this.setStatus(bot.id, 'thinking', { task: 'processando resultado' })
        if (steps >= maxSteps || steps >= softCap) {
          softCapped = steps >= softCap && steps < maxSteps
          try {
            const modelStart = now()
            const result = await this.callModel({
              bot,
              system,
              messages: [...messages, { role: 'user', content: [{ type: 'text', text: softCapped ? 'Você atingiu o orçamento de turnos. Pare agora, diga PRONTO ou PENDENTE e liste o que falta. Não chame ferramentas.' : 'Finalize agora com um resumo curto do que você fez e do resultado, sem chamar ferramentas.' }] }],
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
          break
        }
      }
      if (!finished) finalText = lastText
      const completed = {
        text: finalText || '',
        usage,
        toolCalls: steps,
        artifact: this.takeComputerArtifact(bot.id),
        error: null,
        softCapped,
        filesTouched,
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
      const incomplete = /^\s*(?:PENDENTE|PARCIAL|BLOQUEIO|SEM_ESCRITA|FALTA)\b/imu.test(completed.text)
      if (incomplete) {
        completed.turnId = turn.id
        completed.partial = true
        completed.error = 'entrega textual incompleta (PENDENTE/PARCIAL/BLOQUEIO)'
        this.durable?.updateTurn(turn.id, {
          status: 'partial',
          endedAt: now(),
          result: truncate(completed.text, 12000),
          error: completed.error,
          usage: { ...usage },
          trace: completed.trace,
          step: steps
        })
        if (taskId) this.taskBudget.pause(taskId, completed.error, { state: 'partial', nextAction: 'consolidar ou ampliar o orçamento' })
        this.activity(turn, { phase: 'partial', label: 'Parcial: entrega incompleta', detail: completed.error, tool: null })
        this.recordEvent('turn.partial', { turnId: turn.id, jobId: turn.jobId, data: { error: completed.error, taskId } })
        this.emit({ type: 'turn.updated', turn: this.durable?.getTurn(turn.id) ?? turn })
        void this.durable?.flush()
        return completed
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
      this.activity(turn, { phase: 'completed', label: 'Pronto', detail: null, tool: null })
      this.recordEvent('turn.completed', { turnId: turn.id, jobId: turn.jobId, data: { step: steps, toolCalls: traceToolCalls, taskId, budget: taskId ? this.taskBudget.get(taskId)?.usage : null } })
      if (taskId && !turn.jobId) {
        this.taskBudget.updateData(taskId, { result: truncate(completed.text, 2000), pending: [] })
        this.taskBudget.settle(taskId)
        if (this.taskBudget.get(taskId)?.status === 'completed') this.taskBudget.status(taskId, 'completed')
      }
      this.emit({ type: 'turn.updated', turn: this.durable?.getTurn(turn.id) ?? turn })
      void this.durable?.flush()
      // Jobs interbot são concluídos por runInterbotJob somente depois de
      // validar expects/artefatos. O turno não pode antecipar esse estado.
      if (turn.jobId && !['job-continuation', 'interbot'].includes(turn.kind)) {
        this.durable?.updateJob(turn.jobId, { status: 'completed', result: truncate(completed.text, 12000), completedAt: now() })
      }
      if (turn.kind === 'job-continuation') this.finalizeContinuationTurn(turn, completed)
      bot.lastActivityAt = now()
      bot.currentTask = completed.text ? truncate(completed.text, 160) : ''
      this.store.upsertBot(bot)
      this.setStatus(bot.id, 'idle', { task: '', lastActivityAt: bot.lastActivityAt })
      this.emit({ type: 'bot.cost', botId: bot.id, ...this.costFor(bot.id) })
      this.rememberTurn(turn, completed)
      void this.writeMetrics(bot, turn, 'completed', usage, traceStartedAt, steps, filesTouched, usedLevels)
      return completed
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (error?.code === 'BUDGET_PAUSED' || error?.code === 'STAGNATED') {
        const taskId = turn.taskId
        const snapshot = taskId ? this.taskBudget.get(taskId) : null
        const recoverable = Number(snapshot?.progress?.units ?? 0) > 0 || steps > 0 || Number(usage?.totalTokens ?? 0) > 0 || traceLlmCalls > 0
        const status = recoverable ? 'partial' : 'waiting'
        if (taskId) this.taskBudget.pause(taskId, message, { state: status, nextAction: 'retomar com o checkpoint ou ampliar o orçamento' })
        try { saveCheckpoint('between_steps', null) } catch {}
        this.durable?.updateTurn(turn.id, {
          status,
          error: message,
          endedAt: now(),
          result: truncate(lastText, 12000),
          step: steps
        })
        if (turn.jobId && !['job-continuation', 'interbot'].includes(turn.kind)) {
          this.durable?.updateJob(turn.jobId, { status, error: message, result: truncate(lastText, 12000), completedAt: now() })
        }
        this.activity(turn, { phase: status, label: status === 'partial' ? 'Parcial: orçamento' : 'Aguardando orçamento', detail: truncate(message, 180), tool: null })
        this.recordEvent(status === 'partial' ? 'turn.partial' : 'turn.waiting', { turnId: turn.id, jobId: turn.jobId, data: { error: truncate(message, 500), reason: error.code, taskId, budget: snapshot?.usage } })
        this.emit({ type: 'turn.updated', turn: this.durable?.getTurn(turn.id) ?? turn })
        this.emit({ type: status === 'partial' ? 'task.partial' : 'task.waiting', taskId, error: message, budget: snapshot })
        void this.durable?.flush()
        this.setStatus(bot.id, 'idle', { task: status === 'partial' ? 'parcial; orçamento' : 'aguardando orçamento', lastActivityAt: now() })
        return {
          text: lastText || '',
          turnId: turn.id,
          usage,
          toolCalls: steps,
          artifact: this.takeComputerArtifact(bot.id),
          error: message,
          partial: status === 'partial',
          waiting: status === 'waiting',
          budgetPaused: true,
          taskId,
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
      const unload = this.disposed || /plugin de bots descarregado|descarregado/iu.test(`${message} ${turn.cancelReason ?? ''}`)
      const parentAbort = signal?.aborted ? String(signal.reason ?? 'cancelado pelo pai') : ''
      const cancelled = !unload && (Boolean(turn.cancelReason) || this.stoppedTurns.has(bot.id) || this.killSwitch || /cancel|abort|kill/iu.test(parentAbort))
      const interrupted = unload
      bot.lastActivityAt = now()
      this.store.upsertBot(bot)
      try {
        const phase = toolInFlight || turn.checkpoint?.phase === 'tool_in_flight' ? 'tool_in_flight' : 'between_steps'
        saveCheckpoint(phase, turn.checkpoint?.pendingTool ?? null)
      } catch {}
      this.durable?.updateTurn(turn.id, {
        status: cancelled ? 'cancelled' : interrupted ? 'interrupted' : 'failed',
        error: message,
        cancelReason: cancelled ? (turn.cancelReason || 'cancelado') : null,
        endedAt: now(),
        step: steps
      })
      if (!cancelled && !interrupted) this.learnFromError(bot, { error: message, stage: 'turn', turnId: turn.id })
      this.activity(turn, { phase: cancelled ? 'cancelled' : interrupted ? 'interrupted' : 'failed', label: cancelled ? 'Cancelado' : interrupted ? 'Interrompido' : 'Falhou', detail: truncate(message, 180), tool: null })
      this.recordEvent(cancelled ? 'turn.cancelled' : interrupted ? 'turn.interrupted' : 'turn.failed', { turnId: turn.id, jobId: turn.jobId, data: { error: truncate(message, 500), step: steps } })
      this.emit({ type: 'turn.updated', turn: this.durable?.getTurn(turn.id) ?? turn })
      void this.durable?.flush()
      if (turn.jobId && !['job-continuation', 'interbot'].includes(turn.kind)) {
        this.durable?.updateJob(turn.jobId, {
          status: cancelled ? 'cancelled' : interrupted ? 'interrupted' : 'failed',
          error: message,
          completedAt: now()
        })
      }
      if (taskId) this.taskBudget.status(taskId, cancelled ? 'cancelled' : interrupted ? 'waiting' : 'failed', { data: { error: message } })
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
      void this.writeMetrics(bot, turn, cancelled ? 'cancelled' : interrupted ? 'interrupted' : 'failed', usage, traceStartedAt, steps, filesTouched, usedLevels)
      throw error
    } finally {
      clearTimeout(timer)
      if (signal) signal.removeEventListener?.('abort', abortByParent)
      this.turnControllers.delete(turn.id)
      this.turnStartedAt.delete(turn.id)
      this.commCalls.delete(turn.id)
      if (this.controllers.get(bot.id) === controller) {
        const sibling = [...this.activeTurns.values()].find((entry) => entry.botId === bot.id && entry.run.id !== turn.id)
        const siblingController = sibling ? this.turnControllers.get(sibling.run.id) : null
        if (siblingController) this.controllers.set(bot.id, siblingController)
        else this.controllers.delete(bot.id)
      }
    }
  }

  botByName(value) {
    const result = JobRegistry.resolveAgent(value, this.store.listBots())
    return result.agent ?? null
  }

  resolveBot(value) {
    return JobRegistry.resolveAgent(value, this.store.listBots())
  }

  createManagedBot(manager, input, { taskId = null } = {}) {
    const taskScoped = Boolean(taskId && this.taskBudget.canDelegate(taskId))
    if (!manager?.canManage && !taskScoped) throw new Error('somente um bot gestor ou um coordenador da tarefa pode criar bots')
    const name = String(input?.name ?? '').trim().slice(0, 100)
    if (!name) throw new Error('nome do bot é obrigatório')
    const bot = defaultBot({
      name,
      description: String(input?.description ?? 'Criado por ' + manager.name).slice(0, 600),
      personality: String(input?.personality ?? 'Você é um bot autônomo, direto e útil. Fale em português do Brasil.').slice(0, 6000),
      computerUse: input?.computerUse === true,
      createdBy: manager.id
    })
    if (taskId) {
      const node = this.taskBudget.get(taskId)
      if (node && !this.taskBudget.registerAgent(node.rootTaskId, bot.id)) throw new Error('orçamento de agentes esgotado para esta tarefa')
    }
    this.store.upsertBot(bot)
    this.emit({ type: 'bot.updated', bot: { ...bot, status: this.statusFor(bot) } })
    this.store.addAudit({ kind: 'bot-created', botId: bot.id, tool: 'create_bot', args: { by: manager.id, name }, risk: null, result: `criado por ${manager.name}` })
    return bot
  }

  getExecution(botId) {
    return this.executionSnapshot(botId)
  }

  steerExecution(botId, text) {
    const active = this.activeRuns.get(botId)?.run ?? this.durable?.activeTurn(botId)
    if (!active) return null
    const guidance = this.durable?.addGuidance(active.id, text)
    if (!guidance) return null
    this.recordEvent('guidance.pending', { turnId: active.id, data: { guidanceId: guidance.id, text: guidance.text } })
    this.emit({ type: 'guidance.pending', botId, executionId: active.id, guidance })
    return guidance
  }

  confirmGuidance(turn, guidance) {
    if (!Array.isArray(guidance) || guidance.length === 0) return
    const ids = guidance.map((item) => item.id)
    this.recordEvent('guidance.applied', { turnId: turn.id, data: { ids, texts: guidance.map((item) => item.text) } })
    this.emit({ type: 'guidance.applied', botId: turn.botId, executionId: turn.id, guidance })
    const bot = this.store.getBot(turn.botId)
    if (!bot || !turn.chatKey) return
    try {
      const message = this.store.addMessage(defaultMessage({
        chatKey: turn.chatKey,
        botId: bot.id,
        author: { type: 'system', id: 'system', name: 'Sistema' },
        text: `Orientação aplicada à execução: ${guidance.map((item) => item.text).join(' / ')}`,
        meta: { guidanceApplied: true, executionId: turn.id, guidanceIds: ids }
      }))
      this.emit({ type: 'message', message })
    } catch {}
  }

  async converseWhileBusy(bot, { text, chatKey }) {
    const previous = this.chatChains.get(bot.id) ?? Promise.resolve()
    const task = previous.catch(() => {}).then(() => this._converseWhileBusy(bot, { text, chatKey }))
    const wrapped = task.finally(() => {
      if (this.chatChains.get(bot.id) === wrapped) this.chatChains.delete(bot.id)
    }).catch(() => {})
    this.chatChains.set(bot.id, wrapped)
    return task
  }

  async _converseWhileBusy(bot, { text, chatKey }) {
    const execution = this.executionSnapshot(bot.id)
    if (!execution) {
      this.emit({ type: 'direct.typing', botId: bot.id, name: bot.name, typing: false })
      return null
    }
    const command = String(text ?? '').trim()
    if (/^(pare|para|parar|pausa|pausar|cancele|cancelar|interrompa|interromper)(?:\s+(?:tudo|agora|já|ja))?\b/iu.test(command)) {
      const all = /\b(?:tudo|todos)\b/iu.test(command)
      const pause = /pausa|pausar/iu.test(command)
      if (all) this.stopAll()
      else if (pause) this.pauseBot(bot.id)
      else this.stopTurn(bot.id)
      const message = this.store.addMessage(defaultMessage({
        chatKey,
        botId: bot.id,
        author: { type: 'bot', id: bot.id, name: bot.name },
        text: all ? 'Parei tudo. Quando quiser, retome os bots.' : pause ? 'Pausei a execução. Quando quiser, use Retomar bot.' : 'Parei a execução atual. O histórico e o checkpoint foram preservados.',
        meta: { conversation: true, executionId: execution.executionId, control: all ? 'stop-all' : pause ? 'pause' : 'stop' }
      }))
      this.emit({ type: 'message', message })
      return message
    }
    // Perguntas de status não alteram a execução; orientações são enfileiradas
    // no próprio turno e consumidas no próximo passo do runner.
    const isStatus = /\b(status|andamento|como está|o que está|que horas|quanto falta|entendeu|progresso)\b/iu.test(command) || /\?\s*$/u.test(command)
    if (!isStatus) this.steerExecution(bot.id, command)
    const jobs = execution.jobs ?? []
    const snapshot = [
      `Execução ${execution.executionId}: ${execution.status} / ${execution.phase}`,
      `Atividade: ${execution.label}${execution.detail ? ` — ${execution.detail}` : ''}`,
      `Iniciada em ${new Date(execution.startedAt).toLocaleString('pt-BR')}; passo ${execution.step}${execution.stale ? '; SEM HEARTBEAT RECENTE' : ''}.`,
      jobs.length ? `Jobs: ${jobs.map((job) => `${job.fromName} → ${job.toName}: ${job.status}${job.result ? ` — ${job.result}` : ''}`).join(' | ')}` : 'Nenhum job delegado ainda.',
      isStatus ? 'O humano fez uma pergunta de status.' : 'O humano enviou uma orientação; ela foi anotada para o próximo passo.'
    ].join('\n')
    const history = this.store.getMessages(chatKey, 10)
      .map((message) => `${message.author.type === 'human' ? 'Humano' : message.author.name}: ${message.text}`)
      .join('\n')
    // Prompt compacto de propósito: a lane conversacional não carrega todas as
    // ferramentas/memórias do turno principal e não pode falhar por contexto.
    const system = `Você é ${bot.name}, um bot do DSH. Responda em português do Brasil, direto, em 1 a 3 frases.\n\n${bot.personality ? `PERSONALIDADE (resumo): ${String(bot.personality).slice(0, 1200)}\n\n` : ''}VOCÊ ESTÁ CONVERSANDO ENQUANTO UMA TAREFA RODA EM SEGUNDO PLANO.\n${snapshot}\n\nResponda ao humano agora. Não chame ferramentas, não reinicie a tarefa, não invente progresso. Se for orientação, confirme que ela foi anotada. Se for pergunta, responda com o estado real acima.`
    try {
      this.emit({ type: 'direct.typing', botId: bot.id, name: bot.name, typing: true })
      const result = await this.callModel({
        bot,
        system,
        messages: [{ role: 'user', content: [{ type: 'text', text: `HISTÓRICO RECENTE:\n${history}\n\nÚLTIMA MENSAGEM DO HUMANO:\n${command}` }] }],
        tools: [],
        signal: null
      })
      this.addUsage(bot, result.usage)
      this.checkBudget(bot)
      const out = String(result.text ?? '').trim()
      if (!out) return null
      const message = this.store.addMessage(defaultMessage({
        chatKey,
        botId: bot.id,
        author: { type: 'bot', id: bot.id, name: bot.name },
        text: redact(out),
        meta: { conversation: true, executionId: execution.executionId, usage: result.usage, statusAnswer: isStatus }
      }))
      this.emit({ type: 'message', message })
      return message
    } catch (error) {
      const raw = error instanceof Error ? error.message : String(error)
      const fallback = isStatus
        ? `Tô nisso ainda. Agora: ${execution.label.toLowerCase()}${execution.detail ? ` (${execution.detail})` : ''}.${jobs.length ? ` ${jobs.slice(0, 4).map((job) => `${job.toName}: ${job.status}`).join(', ')}.` : ''}`
        : `Anotei. Vou levar isso em conta no próximo passo.`
      this.recordEvent('conversation.failed', { turnId: execution.executionId, data: { error: truncate(raw, 300) } })
      this.store.addAudit({ kind: 'conversation-error', botId: bot.id, turnId: execution.executionId, tool: 'conversation', args: { text: truncate(command, 200) }, risk: null, result: truncate(raw, 300) })
      const message = this.store.addMessage(defaultMessage({
        chatKey,
        botId: bot.id,
        author: { type: 'bot', id: bot.id, name: bot.name },
        text: fallback,
        meta: { conversation: true, executionId: execution.executionId, conversationError: true, fallback: true }
      }))
      this.emit({ type: 'message', message })
      return message
    } finally {
      this.emit({ type: 'direct.typing', botId: bot.id, name: bot.name, typing: false })
    }
  }

  async sendInterbot(fromBot, toBot, text, { wait = false, signal = null, parentTurnId = null, autoContinue = null, expects = [], threadId = null } = {}) {
    if (!fromBot || !toBot) throw new Error('bots inválidos')
    if (fromBot.id === toBot.id) throw new Error('não fale consigo mesmo')
    const depth = this.interbotDepth.get(fromBot.id) ?? 0
    if (depth >= 3) throw new Error('limite de encadeamento entre bots atingido')
    const parentTurn = parentTurnId ? this.durable?.getTurn(parentTurnId) : null
    const chainDepth = Number(parentTurn?.meta?.jobDepth ?? 0) + 1
    if (chainDepth > 3) throw new Error('limite de encadeamento automático de jobs atingido')
    const job = this.durable?.createJob({
      fromBotId: fromBot.id,
      fromName: fromBot.name,
      toBotId: toBot.id,
      toName: toBot.name,
      text,
      wait,
      parentTurnId,
      autoContinue: autoContinue ?? !wait,
      depth: chainDepth
    }) ?? { id: `job-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, status: 'queued', text }
    job.expects = Array.isArray(expects) ? expects : []
    let rootTaskId = parentTurn?.taskId ? this.taskBudget.get(parentTurn.taskId)?.rootTaskId : null
    if (!rootTaskId) {
      const rootId = threadId ? `task:${threadId}` : `task:${job.id}`
      rootTaskId = this.taskBudget.ensureRoot({
        taskId: rootId,
        botId: fromBot.id,
        jobId: null,
        threadId: threadId ?? null,
        objective: String(text ?? ''),
        expects: []
      })?.taskId ?? rootId
      this.taskBudget.status(rootTaskId, 'waiting')
    }
    const parentTaskId = parentTurn?.taskId ?? rootTaskId
    this.taskBudget.ensureChild({
      taskId: job.id,
      parentTaskId,
      botId: toBot.id,
      jobId: job.id,
      threadId: parentTurn?.threadId ?? threadId ?? null,
      objective: String(text ?? ''),
      expects: job.expects
    })
    if (!this.taskBudget.registerAgent(rootTaskId, toBot.id)) {
      throw new Error('orçamento de agentes esgotado para esta tarefa')
    }
    job.taskId = job.id
    job.rootTaskId = rootTaskId
    job.parentTaskId = parentTaskId
    try { this.runtimeDb.upsertJob(job) } catch {}
    const projectId = parentTurn?.threadId ?? threadId ?? `bot:${fromBot.id}`
    try {
      this.runtimeDb.upsertProject({
        id: projectId,
        name: `Projeto ${fromBot.name} · ${String(projectId).slice(-8)}`,
        status: 'active'
      })
      this.runtimeDb.upsertTask({
        id: job.id,
        projectId,
        title: String(text ?? '').slice(0, 300),
        status: 'queued',
        ownerBotId: toBot.id,
        threadId: parentTurn?.threadId ?? threadId ?? null,
        jobId: job.id,
        parentTaskId: parentTurn?.jobId ?? null,
        data: { fromBotId: fromBot.id, fromName: fromBot.name, toBotId: toBot.id, toName: toBot.name }
      })
      if (parentTurn?.jobId) this.runtimeDb.addTaskDependency(job.id, parentTurn.jobId)
    } catch {}
    try {
      this.runtimeDb.setContext('task', job.id, {
        jobId: job.id,
        fromBotId: fromBot.id,
        fromName: fromBot.name,
        toBotId: toBot.id,
        toName: toBot.name,
        text: String(text ?? '').slice(0, 4000),
        status: 'queued',
        expects: job.expects,
        parentTurnId,
        threadId: parentTurn?.threadId ?? null,
        createdAt: now()
      })
    } catch {}
    try {
      const registry = await this.ensureJobRegistry()
      await registry.create({ id: job.id, fromBotId: fromBot.id, toBotId: toBot.id, text, etapa: 'generico', tentativa: chainDepth, timeoutS: 600, expects })
    } catch {}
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
    if (parentTurnId) this.activity(this.durable?.getTurn(parentTurnId), { phase: 'waiting_job', label: `Aguardando ${toBot.name}`, detail: `job ${job.id}`, tool: 'send_bot_message' })
    this.recordEvent('job.queued', { jobId: job.id, turnId: parentTurnId, data: { fromBotId: fromBot.id, toBotId: toBot.id, wait: Boolean(wait) } })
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
      if (finished && ['completed', 'failed', 'cancelled', 'interrupted', 'partial', 'waiting'].includes(finished.status)) this.jobPromises.delete(job.id)
    }).catch(() => {})
    this.jobPromises.set(job.id, promise)
    if (wait) {
      const result = await this.waitJob(job.id, { timeoutMs: Number(this.config.interbotTimeoutMs) || 600000, signal })
      if (result.status !== 'completed') throw new Error(result.error || `job ${job.id} terminou como ${result.status}`)
      return result.result ?? ''
    }
    return { jobId: job.id, status: 'queued' }
  }

  validateJobReply(reply, expects = []) {
    const value = String(reply ?? '').trim()
    if (!value) return Array.isArray(expects) && expects.length > 0 ? { ok: true } : { ok: false, partial: false, error: 'job sem resultado textual' }
    if (/^\s*(?:PENDENTE|PARCIAL|BLOQUEIO|SEM_ESCRITA|FALTA)\b/imu.test(value) || /\b(?:PENDENTE|PARCIAL)\b/iu.test(value)) {
      return { ok: false, partial: true, error: 'job entregou PENDENTE/PARCIAL; o coordenador deve consolidar ou redespachar' }
    }
    if (Array.isArray(expects) && expects.length > 0 && !value) return { ok: false, partial: false, error: 'job sem contrato de entrega' }
    return { ok: true }
  }

  async runInterbotJob(job, fromBot, toBot, text, signal) {
    const depth = (this.interbotDepth.get(toBot.id) ?? 0) + 1
    this.interbotDepth.set(toBot.id, depth)
    this.durable?.updateJob(job.id, { status: 'running', startedAt: now() })
    try { this.runtimeDb.upsertJob({ ...this.getJob(job.id), status: 'running', startedAt: now() }) } catch {}
    try {
      const task = this.runtimeDb.getContext('task', job.id) ?? { jobId: job.id }
      this.runtimeDb.setContext('task', job.id, { ...task, status: 'running', startedAt: now() })
      this.runtimeDb.updateTask(job.id, { status: 'running', data: { startedAt: now() } })
    } catch {}
    try { await this.jobRegistry.transition(job.id, 'delivered'); await this.jobRegistry.transition(job.id, 'running') } catch {}
    this.recordEvent('job.started', { jobId: job.id, turnId: job.turnId ?? job.parentTurnId })
    try {
      const prompt = `[MENSAGEM DIRETA DE BOT — fora de grupo]\nDe: ${fromBot.name} (bot)\nPara: ${toBot.name}\n\n${text}\n\nResponda à mensagem acima de forma curta. Se precisar de um dado que só ${fromBot.name} tem, peça de volta com send_bot_message.`
      const result = await this.runTurn(toBot, {
        prompt,
        kind: 'interbot',
        chatKey: chatKeyForBot(toBot.id),
        parentTurnId: job.parentTurnId,
        jobId: job.id,
        signal
      })
      const reply = String(result.text ?? '').trim()
      if (result.partial || result.waiting || result.budgetPaused) {
        const status = result.waiting ? 'waiting' : 'partial'
        this.durable?.updateJob(job.id, { status, result: reply || null, error: result.error ?? 'orçamento pausado', completedAt: now() })
        try { this.runtimeDb.upsertJob({ ...this.getJob(job.id), status, result: reply || null, error: result.error ?? 'orçamento pausado', completedAt: now() }) } catch {}
        try { this.runtimeDb.updateTask(job.id, { status, data: { error: result.error ?? 'orçamento pausado', result: reply } }) } catch {}
        if (job.taskId) this.taskBudget.settle(this.taskBudget.get(job.taskId)?.rootTaskId ?? job.taskId, { fromChild: true })
        try { await this.jobRegistry.transition(job.id, 'partial', { error: result.error ?? 'orçamento pausado' }) } catch {}
        this.recordEvent(status === 'partial' ? 'job.partial' : 'job.waiting', { jobId: job.id, turnId: result.turnId, data: { error: result.error, taskId: result.taskId } })
        if (reply) {
          const record = this.store.addInterbot({ jobId: job.id, fromBotId: toBot.id, fromName: toBot.name, toBotId: fromBot.id, toName: fromBot.name, text: reply, reply: true, parentTurnId: result.turnId ?? null })
          this.emit({ type: 'interbot.message', message: record })
        }
        this.emit({ type: 'interbot.job', job: this.getJob(job.id) })
        return reply
      }
      const expects = Array.isArray(job.expects) ? job.expects : []
      const validation = this.validateJobReply(reply, expects)
      if (!validation.ok) {
        const status = validation.partial ? 'partial' : 'failed'
        this.durable?.updateJob(job.id, { status, result: reply || null, error: validation.error, completedAt: now() })
        if (job.taskId) {
          this.taskBudget.status(job.taskId, status, { data: { error: validation.error, result: reply } })
          this.taskBudget.settle(this.taskBudget.get(job.taskId)?.rootTaskId ?? job.taskId, { fromChild: true })
        }
        try { await this.jobRegistry.transition(job.id, validation.partial ? 'partial' : 'failed', { error: validation.error }) } catch {}
        this.recordEvent(validation.partial ? 'job.partial' : 'job.failed', { jobId: job.id, turnId: result.turnId ?? job.parentTurnId, data: { error: validation.error } })
        this.emit({ type: 'interbot.job', job: this.getJob(job.id) })
        return reply
      }
      const validArtifacts = []
      for (const relative of expects) {
        try {
          const file = path.isAbsolute(relative) ? relative : path.resolve(this.store.sharedWorkspace(), relative)
          const stat = await fs.stat(file)
          if (!stat.isFile() || stat.size <= 0) throw new Error('vazio')
          validArtifacts.push({ path: relative, bytes: stat.size })
        } catch { throw new Error(`artefato esperado ausente ou vazio: ${relative}`) }
      }
      if (!reply && !expects.length) throw new Error('job sem resultado textual e sem artefato esperado')
      if (reply || expects.length) {
        const jobTurn = result.turnId ? this.durable?.getTurn(result.turnId) : null
        for (const artifact of validArtifacts) {
          try {
            this.runtimeDb.registerArtifact({
              id: `file:${job.id}:${artifact.path}`,
              turnId: result.turnId ?? null,
              threadId: jobTurn?.threadId ?? null,
              jobId: job.id,
              kind: 'file',
              path: artifact.path,
              name: path.basename(artifact.path),
              bytes: artifact.bytes
            })
          } catch {}
        }
        try {
          const task = this.runtimeDb.getContext('task', job.id) ?? { jobId: job.id }
          this.runtimeDb.setContext('task', job.id, {
            ...task,
            status: 'completed',
            result: reply,
            artifacts: validArtifacts,
            threadId: jobTurn?.threadId ?? task.threadId ?? null,
            completedAt: now()
          })
          this.runtimeDb.updateTask(job.id, { status: 'completed', data: { result: reply, artifacts: validArtifacts, completedAt: now() } })
        } catch {}
        this.durable?.updateJob(job.id, { status: 'completed', result: reply, artifact: validArtifacts[0] ?? null, completedAt: now() })
        if (job.taskId) {
          this.taskBudget.status(job.taskId, 'completed', { data: { result: reply, artifacts: validArtifacts } })
          this.taskBudget.settle(this.taskBudget.get(job.taskId)?.rootTaskId ?? job.taskId, { fromChild: true })
        }
        try { await this.jobRegistry.transition(job.id, 'completed', { result: reply, artifacts: validArtifacts }) } catch {}
        this.recordEvent('job.completed', { jobId: job.id, turnId: job.turnId ?? job.parentTurnId, data: { replyLength: reply.length } })
        try {
          this.runtimeDb.transaction(() => {
            this.runtimeDb.upsertJob({ ...this.getJob(job.id), status: 'completed', result: reply, completedAt: now() })
            this.runtimeDb.enqueueOutbox({ type: 'job.completed', botId: fromBot.id, payload: { jobId: job.id, toName: toBot.name, result: reply }, dedupeKey: `${job.id}:completed` })
            this.runtimeDb.event('job.completed', job.id, { toBotId: toBot.id })
          })
          await this.drainOutbox(fromBot.id)
        } catch {}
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
      }
      this.emit({ type: 'interbot.job', job: this.getJob(job.id) })
      if (job.parentTurnId) this.activity(this.durable?.getTurn(job.parentTurnId), { phase: 'thinking', label: `Resultado de ${job.toName} recebido`, detail: null, tool: null })
      void this.maybeContinueJob(this.getJob(job.id))
      return reply
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const cancelled = /cancel|abort|kill switch/iu.test(message) || signal.aborted
      try {
        const task = this.runtimeDb.getContext('task', job.id) ?? { jobId: job.id }
        this.runtimeDb.setContext('task', job.id, { ...task, status: cancelled ? 'cancelled' : 'failed', error: truncate(message, 1000), completedAt: now() })
        this.runtimeDb.updateTask(job.id, { status: cancelled ? 'cancelled' : 'failed', data: { error: truncate(message, 1000), completedAt: now() } })
      } catch {}
      try { await this.jobRegistry.transition(job.id, cancelled ? 'cancelled' : 'failed', { error: message }) } catch {}
      this.durable?.updateJob(job.id, {
        status: cancelled ? 'cancelled' : 'failed',
        error: message,
        completedAt: now()
      })
      if (job.taskId) {
        this.taskBudget.status(job.taskId, cancelled ? 'cancelled' : 'failed', { data: { error: message } })
        this.taskBudget.settle(this.taskBudget.get(job.taskId)?.rootTaskId ?? job.taskId, { fromChild: true })
      }
      this.recordEvent(cancelled ? 'job.cancelled' : 'job.failed', { jobId: job.id, turnId: job.turnId ?? job.parentTurnId, data: { error: truncate(message, 500) } })
      try {
        const outbox = await this.ensureOutbox()
        await outbox.enqueue({ type: cancelled ? 'job.cancelled' : 'job.failed', botId: fromBot.id, payload: { jobId: job.id, error: truncate(message, 500) }, dedupeKey: `${job.id}:${cancelled ? 'cancelled' : 'failed'}` })
        await this.drainOutbox(fromBot.id)
      } catch {}
      this.emit({ type: 'interbot.job', job: this.getJob(job.id) })
      throw error
    } finally {
      this.jobControllers.delete(job.id)
      const current = this.interbotDepth.get(toBot.id) ?? 1
      if (current <= 1) this.interbotDepth.delete(toBot.id)
      else this.interbotDepth.set(toBot.id, current - 1)
    }
  }

  finalizeContinuationTurn(turn, result = null) {
    if (!turn || turn.kind !== 'job-continuation' || !turn.jobId) return false
    const job = this.durable?.getJob(turn.jobId)
    if (!job) return false
    const text = String(result?.text ?? turn.result ?? '').trim()
    const bot = this.store.getBot(turn.botId)
    const chatKey = turn.chatKey || (bot ? chatKeyForBot(bot.id) : null)
    if (bot && chatKey) {
      const existing = this.store.getMessages(chatKey, 200).some((message) => message.meta?.turnId === turn.id && message.meta?.jobId === job.id && message.meta?.continuation)
      if (!existing && text) {
        const message = this.store.addMessage(defaultMessage({
          chatKey,
          botId: bot.id,
          author: { type: 'bot', id: bot.id, name: bot.name },
          text: redact(text),
          attachments: result?.artifact ? [{ kind: 'screenshot', artifact: result.artifact, url: `/bots-api/artifacts/${result.artifact}` }] : [],
          meta: { turnId: turn.id, jobId: job.id, continuation: true, usage: result?.usage, trace: result?.trace }
        }))
        this.emit({ type: 'message', message })
      }
    }
    this.durable.updateJob(job.id, { continuationStatus: 'completed', continuationTurnId: turn.id })
    this.recordEvent('job.continuation_completed', { jobId: job.id, turnId: turn.id, data: { textLength: text.length } })
    return true
  }

  finalizeJobContinuations() {
    for (const job of this.durable?.listJobs({ status: 'completed', limit: 1000 }) ?? []) {
      if (!job.autoContinue || !job.continuationTurnId) continue
      if (job.continuationStatus === 'completed' || job.continuationStatus === 'skipped') continue
      const turn = this.durable.getTurn(job.continuationTurnId)
      if (!turn) continue
      if (turn.status === 'completed') {
        this.finalizeContinuationTurn(turn)
      } else if (['failed', 'cancelled', 'partial', 'waiting', 'interrupted'].includes(turn.status)) {
        this.durable.updateJob(job.id, { continuationStatus: turn.status === 'partial' || turn.status === 'waiting' ? 'partial' : 'failed', continuationError: turn.error ?? turn.status })
        this.recordEvent('job.continuation_failed', { jobId: job.id, turnId: turn.id, data: { error: turn.error ?? turn.status, status: turn.status } })
      }
    }
  }

  async maybeContinueJob(job) {
    if (!job || !job.autoContinue || job.wait) return false
    if (['completed', 'failed', 'skipped'].includes(job.continuationStatus)) return false
    if (job.continuationStatus === 'scheduled' && job.continuationTurnId) return false
    if (job.continuationStatus === 'scheduled' && job.continuationScheduledAt && now() - Number(job.continuationScheduledAt) < 2000) return false
    if (!job.parentTurnId) {
      this.durable?.updateJob(job.id, { continuationStatus: 'skipped', continuationTurnId: null })
      this.recordEvent('job.continuation_skipped', { jobId: job.id, data: { reason: 'sem turno pai' } })
      return false
    }
    const parentTurn = this.durable?.getTurn(job.parentTurnId)
    if (!parentTurn) {
      this.durable?.updateJob(job.id, { continuationStatus: 'skipped', continuationError: 'turno pai não existe mais' })
      this.recordEvent('job.continuation_skipped', { jobId: job.id, data: { reason: 'turno pai ausente' } })
      return false
    }
    if (parentTurn.groupId) {
      this.durable?.updateJob(job.id, { continuationStatus: 'skipped', continuationError: 'continuação automática de grupo exige orquestrador' })
      this.recordEvent('job.continuation_skipped', { jobId: job.id, data: { reason: 'grupo' } })
      return false
    }
    const parentBot = this.store.getBot(parentTurn.botId)
    if (!parentBot) {
      this.durable?.updateJob(job.id, { continuationStatus: 'skipped', continuationError: 'bot pai não existe mais' })
      return false
    }
    const chatKey = parentTurn.chatKey || chatKeyForBot(parentBot.id)
    const resultText = String(job.result ?? '').trim()
    const history = this.store.getMessages(chatKey, 18)
      .map((message) => `${message.author.type === 'human' ? 'Humano' : message.author.name}: ${message.text}`)
      .join('\n')
    const prompt = `CONTINUAÇÃO AUTOMÁTICA DO JOB ${job.id}.\nO bot ${job.toName} concluiu a delegação.\nResultado:\n${resultText || '(sem resposta)'}\n\nHISTÓRICO RECENTE:\n${history}\n\nContinue o trabalho original a partir deste resultado. Não envie a mesma mensagem de novo para ${job.toName}; se precisar de outro bot, crie um novo job com send_bot_message. Responda ao humano com o próximo passo ou o resultado final.`
    // Cria e persiste o turno de continuação ANTES do await. O job aponta para
    // ele, então um crash/reinício não agenda uma segunda continuação e o
    // prompt completo fica no journal desde o primeiro instante.
    const continuationTurn = this.durable?.createTurn({
      botId: parentBot.id,
      parentTurnId: parentTurn.id,
      jobId: job.id,
      groupId: null,
      kind: 'job-continuation',
      chatKey,
      threadId: parentTurn.threadId || chatKey,
      prompt,
      meta: { jobContinuation: true, jobDepth: Number(job.depth) || 1 }
    })
    this.durable?.updateJob(job.id, {
      continuationStatus: 'scheduled',
      continuationTurnId: continuationTurn?.id ?? null,
      continuationError: null,
      continuationScheduledAt: now()
    })
    this.recordEvent('job.continuation_scheduled', { jobId: job.id, turnId: continuationTurn?.id ?? parentTurn.id, data: { parentBotId: parentBot.id } })
    const system = this.store.addMessage(defaultMessage({
      chatKey,
      botId: parentBot.id,
      author: { type: 'system', id: 'system', name: 'Sistema' },
      text: `Resultado do job ${job.id} de ${job.toName}:\n${resultText || '(sem resposta)'}`,
      meta: { jobId: job.id, kind: 'job-result', parentTurnId: parentTurn.id }
    }))
    this.emit({ type: 'message', message: system })
    try {
      this.emit({ type: 'direct.typing', botId: parentBot.id, name: parentBot.name, typing: true })
      const result = await this.runTurn(parentBot, {
        prompt,
        chatKey,
        kind: 'job-continuation',
        parentTurnId: parentTurn.id,
        jobId: job.id,
        turnId: continuationTurn?.id ?? null
      })
      const text = String(result.text ?? '').trim()
      this.durable?.updateJob(job.id, { continuationStatus: 'completed', continuationTurnId: result.turnId ?? continuationTurn?.id ?? null })
      void this.ensureInbox().then((inbox) => inbox.ackKey(`${job.id}:completed`)).catch(() => {})
      this.recordEvent('job.continuation_completed', { jobId: job.id, turnId: result.turnId ?? parentTurn.id, data: { textLength: text.length } })
      return true
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.durable?.updateJob(job.id, { continuationStatus: 'failed', continuationError: message })
      this.recordEvent('job.continuation_failed', { jobId: job.id, turnId: parentTurn.id, data: { error: truncate(message, 500) } })
      this.store.addMessage(defaultMessage({
        chatKey,
        botId: parentBot.id,
        author: { type: 'system', id: 'system', name: 'Sistema' },
        text: `A continuação automática do job ${job.id} falhou: ${message}`,
        meta: { jobId: job.id, kind: 'job-continuation-error' }
      }))
      return false
    } finally {
      this.emit({ type: 'direct.typing', botId: parentBot.id, name: parentBot.name, typing: false })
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

  cancelTurn(botId, reason = 'cancelado pelo humano', turnId = null) {
    let active = false
    for (const [id, item] of this.activeTurns) {
      if (item.botId !== botId) continue
      if (turnId && id !== turnId) continue
      const controller = this.turnControllers.get(id)
      if (controller) {
        active = true
        try { controller.abort(new Error(reason)) } catch {}
      }
      if (item.run) {
        item.run.cancelReason = reason
        if (item.run.taskId) this.taskBudget.cancelTree(item.run.taskId, reason)
        this.durable?.updateTurn(item.run.id, { cancelReason: reason })
        this.runtimeDb.cancelMailbox(item.run.id, reason)
      }
    }
    const queue = this.queues.get(botId) ?? []
    const kept = []
    for (const item of queue) {
      const matches = !turnId || item.run?.id === turnId
      if (!matches) { kept.push(item); continue }
      if (item.run) {
        if (item.run.taskId) this.taskBudget.cancelTree(item.run.taskId, reason)
        this.durable?.updateTurn(item.run.id, { status: 'cancelled', cancelReason: reason, endedAt: now() })
        this.runtimeDb.cancelMailbox(item.run.id, reason)
      }
      try { item.reject(Object.assign(new Error(reason), { code: 'CANCELLED' })) } catch {}
    }
    this.queues.set(botId, kept)
    return active
  }

  stopTurn(botId) {
    const bot = this.store.getBot(botId)
    if (!bot) return false
    const active = this.cancelTurn(botId, 'resposta interrompida pelo humano')
    if (this.activeCount(botId) <= 1) this.releaseComputer(botId, 'resposta interrompida')
    const current = this.statuses.get(botId)
    if (this.activeCount(botId) <= 1 && !bot.paused && !this.killSwitch && (!current || current.status !== 'paused')) {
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
    try { this.runtimeDb.resetRunningMailbox() } catch {}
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
    this.turnControllers.clear()
    this.turnStartedAt.clear()
    this.activeTurns.clear()
    this.activeRuns.clear()
    await this.durable?.close()
  }



}
