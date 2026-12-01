import { chatKeyForGroup, defaultMessage } from './store.js'
import { now, redact, similarity, sleep, truncate } from './util.js'

function formatTime(ts) {
  return new Date(ts).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
}

function mentionNames(text) {
  const names = []
  const regex = /@([\p{L}\p{N}_-]+(?:\s+[\p{L}\p{N}_-]+)?)/gu
  let match
  while ((match = regex.exec(String(text ?? '')))) {
    names.push(match[1].trim().toLowerCase())
  }
  return names
}

export class GroupRunner {
  constructor({ runner, store, bus, config, logger }) {
    this.runner = runner
    this.store = store
    this.bus = bus
    this.config = config
    this.logger = logger
    this.states = new Map()
  }

  emit(event) {
    this.bus?.broadcast?.(event)
  }

  groupState(groupId) {
    let state = this.states.get(groupId)
    if (!state) {
      state = { running: false, interrupted: false, pendingSeed: null, activeBotId: null }
      this.states.set(groupId, state)
    }
    return state
  }

  transcript(group, limit = 26) {
    const messages = this.store.getMessages(chatKeyForGroup(group.id), limit)
    const names = new Map()
    for (const botId of group.memberBotIds) {
      const bot = this.store.getBot(botId)
      if (bot) names.set(bot.id, bot.name)
    }
    return messages
      .filter((message) => message.author.type !== 'system' || message.text)
      .map((message) => {
        const author = message.author.type === 'human'
          ? 'HUMANO'
          : message.author.type === 'bot'
            ? (names.get(message.author.id) ?? message.author.name)
            : 'SISTEMA'
        const reply = message.replyTo ? ` (respondendo a ${message.replyTo.authorName ?? 'mensagem'})` : ''
        const files = message.attachments?.length ? ` [anexos: ${message.attachments.map((item) => `${item.name}${item.path ? ` em ${item.path}` : ''}`).join(', ')}]` : ''
        return `[${formatTime(message.createdAt)}] ${author}${reply}: ${message.text}${files}`
      })
      .join('\n')
  }

  buildPrompt(group, bot, seedMessage = null, options = {}) {
    const members = group.memberBotIds
      .map((id) => this.store.getBot(id))
      .filter(Boolean)
      .map((member) => `${member.name}${member.id === bot.id ? ' (você)' : ''}: ${member.description || member.personality.slice(0, 160)}`)
      .join('\n')
    const transcript = this.transcript(group, 30) || '(sem mensagens ainda)'
    const mode = group.mode === 'free'
      ? 'conversa livre — os bots podem conversar entre si até o limite do grupo'
      : 'só quando o humano falar — responda apenas quando for mencionado ou responder a algo seu'
    const seed = seedMessage
      ? `\nMENSAGEM HUMANA MAIS RECENTE:\n[Humano] ${seedMessage.text}${seedMessage.attachments?.length ? ` [anexos: ${seedMessage.attachments.map((item) => `${item.name}${item.path ? ` em ${item.path}` : ''}`).join(', ')}]` : ''}\n`
      : ''
    return `Você está no grupo "${group.name}" do DSH, um chat de bots parecido com um grupo de WhatsApp.
Tema do grupo: ${group.topic || '(sem tema definido)'}
Modo: ${mode}
Membros:
${members}
${seed}
TRANSCRIÇÃO RECENTE:
${transcript}

Agora responda como ${bot.name}. Regras:
- Fale em português do Brasil, com naturalidade e personalidade própria.
- Responda diretamente ao que foi dito, concorde ou discorde com argumentos, e proponha próximos passos quando fizer sentido.
- Se outro bot foi mencionado com @Nome, deixe essa pessoa falar; você só fala se tiver algo relevante.
- Você pode usar ferramentas (inclusive o computador) para fazer o trabalho. Se executar algo, relate o resultado e o que viu.
- Não repita a fala de outro bot. Não escreva um monólogo.
- Se houver uma mensagem recente de outro bot, reaja a ela (concorde, discorde ou complemente).
- Use PASS somente se você realmente não tiver nada a acrescentar; não use PASS para evitar falar.
- Não crie arquivos, sites, protótipos ou código sem um pedido explícito do humano. Em conversa de grupo, contribua com texto curto e concreto.
- ${options.force ? 'É a sua vez de falar: dê uma opinião concreta agora. Não use PASS nesta resposta.' : 'Mantenha a resposta curta (até ~1200 caracteres), a menos que esteja relatando uma tarefa.'}
- Não revele segredos nem credenciais.`
  }

  async handleHumanMessage(group, text, { replyTo = null, mentions = [], attachments = [] } = {}) {
    const message = this.store.addMessage(defaultMessage({
      chatKey: chatKeyForGroup(group.id),
      groupId: group.id,
      author: { type: 'human', id: 'human', name: 'Você' },
      text,
      replyTo,
      mentions,
      attachments
    }))
    this.emit({ type: 'message', message })
    if (this.runner.killSwitch) return message
    if (group.paused) return message
    this.requestDrive(group, message)
    return message
  }

  requestDrive(group, seedMessage) {
    const state = this.groupState(group.id)
    if (state.running) {
      state.interrupted = true
      state.pendingSeed = seedMessage
      return
    }
    void this.drive(group.id, seedMessage)
  }

  async drive(groupId, seedMessage) {
    const group = this.store.getGroup(groupId)
    if (!group || group.paused || this.runner.killSwitch) return
    const state = this.groupState(groupId)
    if (state.running) {
      state.interrupted = true
      state.pendingSeed = seedMessage
      return
    }
    state.running = true
    state.interrupted = false
    try {
      const mentioned = this.matchMentionedBots(group, seedMessage?.text ?? '', seedMessage?.mentions ?? [])
      if (mentioned.length > 0) {
        // Explicit @mention (or a named bot) gets the floor: only those bots
        // answer, once each, and the free conversation does not continue.
        for (const bot of mentioned) {
          if (state.interrupted) break
          await this.runBotTurn(group, bot, seedMessage, state, { force: true, mentionOnly: true })
        }
        return
      }
      if (group.mode === 'mention' && mentioned.length === 0) {
        const replyBot = seedMessage?.replyTo?.author?.type === 'bot' ? seedMessage.replyTo.author.id : null
        if (replyBot && group.memberBotIds.includes(replyBot)) {
          await this.runBotTurn(group, this.store.getBot(replyBot), seedMessage, state)
        }
        return
      }
      const candidates = mentioned.length > 0 ? mentioned : group.memberBotIds.map((id) => this.store.getBot(id)).filter(Boolean)
      if (group.mode === 'mention') {
        for (const bot of candidates.slice(0, 3)) {
          if (state.interrupted) break
          await this.runBotTurn(group, bot, seedMessage, state)
        }
        return
      }
      await this.freeConversation(group, candidates, seedMessage, state)
    } catch (error) {
      this.logger?.warn?.(`bots: grupo ${group?.name ?? groupId} falhou: ${String(error)}`)
      this.systemMessage(groupId, `O grupo parou por erro: ${error instanceof Error ? error.message : String(error)}`)
    } finally {
      state.running = false
      state.activeBotId = null
      const pending = state.pendingSeed
      state.pendingSeed = null
      if (pending && !group.paused && !this.runner.killSwitch) {
        setTimeout(() => void this.drive(groupId, pending), 300)
      }
    }
  }

  async freeConversation(group, candidates, seedMessage, state) {
    let lastSpeakerId = seedMessage?.author?.type === 'bot' ? seedMessage.author.id : null
    let messageCount = 0
    let groupTokens = 0
    const passed = new Set()
    let lastBotTexts = []
    const limit = Math.max(1, Math.min(group.maxBotMessages, this.config.maxGroupBotMessages ?? 12))
    while (messageCount < limit) {
      if (this.runner.killSwitch) break
      if (group.paused) break
      if (state.interrupted) break
      const latest = this.store.getMessages(chatKeyForGroup(group.id), 1)[0]
      const speaker = this.chooseSpeaker(group, candidates, latest, lastSpeakerId, passed)
      if (!speaker) break
      let result = await this.runBotTurn(group, speaker, latest, state)
      if (!result && messageCount === 0) {
        result = await this.runBotTurn(group, speaker, latest, state, { force: true })
      }
      if (!result) {
        passed.add(speaker.id)
        if (passed.size >= candidates.length) break
        continue
      }
      passed.clear()
      messageCount += 1
      groupTokens += result.usage?.totalTokens ?? 0
      lastSpeakerId = speaker.id
      lastBotTexts.push(result.text)
      if (lastBotTexts.length > 3) lastBotTexts = lastBotTexts.slice(-3)
      if (groupTokens >= group.maxTokens) {
        this.systemMessage(group.id, `Limite de ${group.maxTokens.toLocaleString('pt-BR')} tokens do grupo atingido. Conversa pausada.`)
        group.paused = true
        this.store.upsertGroup(group)
        this.emit({ type: 'group.updated', group })
        break
      }
      if (lastBotTexts.length >= 2) {
        const a = lastBotTexts.at(-2)
        const b = lastBotTexts.at(-1)
        if (similarity(a, b) >= 0.86) {
          this.systemMessage(group.id, 'Detectei repetição na conversa. Grupo pausado para evitar loop.')
          group.paused = true
          this.store.upsertGroup(group)
          this.emit({ type: 'group.updated', group })
          break
        }
      }
      if (state.interrupted) break
      await sleep(group.speedMs)
    }
    if (!group.paused && messageCount >= limit) {
      this.systemMessage(group.id, `Limite de ${limit} mensagens seguidas de bots atingido. O grupo foi pausado; envie uma mensagem para retomar.`)
      group.paused = true
      this.store.upsertGroup(group)
      this.emit({ type: 'group.updated', group })
    }
  }

  matchMentionedBots(group, text, explicit = []) {
    const names = new Set([...mentionNames(text), ...explicit.map((value) => String(value).toLowerCase())])
    const body = String(text ?? '').toLowerCase()
    return group.memberBotIds
      .map((id) => this.store.getBot(id))
      .filter((bot) => {
        if (!bot) return false
        const lower = bot.name.toLowerCase()
        if (names.has(lower) || [...names].some((name) => lower.startsWith(name) || name.startsWith(lower))) return true
        if (names.size > 0) return false
        return new RegExp(`(^|[^\\p{L}\\p{N}])${lower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^\\p{L}\\p{N}]|$)`, 'iu').test(body)
      })
  }

  chooseSpeaker(group, candidates, latest, lastSpeakerId, passed) {
    const pool = candidates.filter((bot) => bot && !passed.has(bot.id))
    if (pool.length === 0) return null
    const notLast = pool.filter((bot) => bot.id !== lastSpeakerId)
    const eligible = notLast.length > 0 ? notLast : pool
    const mentioned = latest ? this.matchMentionedBots(group, latest.text ?? '', latest.mentions ?? []) : []
    if (mentioned.length > 0) {
      const target = mentioned.find((bot) => eligible.some((item) => item.id === bot.id) && bot.id !== latest?.author?.id)
      if (target) return target
    }
    if (latest?.replyTo?.author?.type === 'bot') {
      const target = eligible.find((bot) => bot.id === latest.replyTo.author.id)
      if (target) return target
    }
    const words = new Set(String(latest?.text ?? '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/gu, '').split(/\W+/u).filter((word) => word.length > 3))
    let best = null
    let bestScore = -Infinity
    for (const bot of eligible) {
      const profile = `${bot.name} ${bot.description} ${bot.personality}`.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/gu, '')
      let score = 0
      for (const word of words) if (profile.includes(word)) score += 1
      const lastSpoke = this.store.getMessages(chatKeyForGroup(group.id), 40)
        .filter((message) => message.author.type === 'bot' && message.author.id === bot.id)
        .at(-1)?.createdAt ?? 0
      score += Math.min(3, Math.max(0, (now() - lastSpoke) / 120000))
      score += Math.random() * 0.4
      if (score > bestScore) {
        best = bot
        bestScore = score
      }
    }
    return best
  }

  async runBotTurn(group, bot, seedMessage, state, options = {}) {
    if (!bot || this.runner.killSwitch || group.paused) return null
    state.activeBotId = bot.id
    this.emit({ type: 'group.typing', groupId: group.id, botId: bot.id, name: bot.name, typing: true })
    try {
      const prompt = this.buildPrompt(group, bot, seedMessage, options)
      const result = await this.runner.runTurn(bot, { prompt, groupId: group.id, chatKey: chatKeyForGroup(group.id), kind: 'group' })
      if (result?.stopped) {
        this.systemMessage(group.id, `Resposta de ${bot.name} interrompida.`)
        return null
      }
      const text = String(result.text ?? '').trim()
      if (!text || /^PASS[\s.!]*$/iu.test(text)) return null
      const message = this.store.addMessage(defaultMessage({
        chatKey: chatKeyForGroup(group.id),
        groupId: group.id,
        author: { type: 'bot', id: bot.id, name: bot.name },
        text: truncate(redact(text), 8000),
        mentions: mentionNames(text),
        attachments: result.artifact ? [{ kind: 'screenshot', artifact: result.artifact, url: `/bots-api/artifacts/${result.artifact}` }] : [],
        meta: { turnId: result.turnId, usage: result.usage, toolCalls: result.toolCalls, trace: result.trace }
      }))
      this.emit({ type: 'message', message })
      return { text, usage: result.usage, message }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.systemMessage(group.id, /cancelad|interrompid/iu.test(message) ? `Resposta de ${bot.name} interrompida.` : `${bot.name} falhou: ${message}`)
      return null
    } finally {
      this.emit({ type: 'group.typing', groupId: group.id, botId: bot.id, name: bot.name, typing: false })
      state.activeBotId = null
    }
  }

  systemMessage(groupId, text) {
    const group = this.store.getGroup(groupId)
    if (!group) return null
    const message = this.store.addMessage(defaultMessage({
      chatKey: chatKeyForGroup(groupId),
      groupId,
      author: { type: 'system', id: 'system', name: 'Sistema' },
      text
    }))
    this.emit({ type: 'message', message })
    return message
  }

  pauseGroup(groupId, reason = 'pausado pelo humano') {
    const group = this.store.getGroup(groupId)
    if (!group) return false
    group.paused = true
    this.store.upsertGroup(group)
    const state = this.groupState(groupId)
    state.interrupted = true
    if (state.activeBotId) this.runner.cancelTurn(state.activeBotId)
    this.emit({ type: 'group.updated', group })
    return true
  }

  resumeGroup(groupId) {
    const group = this.store.getGroup(groupId)
    if (!group) return false
    group.paused = false
    this.store.upsertGroup(group)
    this.emit({ type: 'group.updated', group })
    return true
  }

  stopGroup(groupId) {
    const group = this.store.getGroup(groupId)
    if (!group) return false
    group.paused = true
    this.store.upsertGroup(group)
    const state = this.groupState(groupId)
    state.interrupted = true
    state.pendingSeed = null
    if (state.activeBotId) this.runner.cancelTurn(state.activeBotId)
    this.emit({ type: 'group.updated', group })
    this.systemMessage(groupId, 'Parar tudo: conversa interrompida.')
    return true
  }

  pauseAll() {
    for (const group of this.store.listGroups()) this.pauseGroup(group.id, 'kill switch')
  }

  resumeAll() {
    for (const group of this.store.listGroups()) {
      if (!this.runner.killSwitch) this.resumeGroup(group.id)
    }
  }

  dispose() {
    for (const group of this.store.listGroups()) {
      const state = this.states.get(group.id)
      if (state?.activeBotId) this.runner.cancelTurn(state.activeBotId, 'plugin de bots descarregado')
    }
    this.states.clear()
  }
}
