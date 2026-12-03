import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { chatKeyForBot, defaultMessage } from './store.js'
import { now, redact, truncate, uid } from './util.js'

const PROTOCOL = '2025-03-26'
const MAX_BODY = 1024 * 1024

function json(res, status, value, extra = {}) {
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
    ...extra
  })
  res.end(body)
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY) return reject(new Error('body muito grande'))
      chunks.push(chunk)
    })
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}) } catch { reject(new Error('JSON inválido')) }
    })
    req.on('error', reject)
  })
}

function hashToken(token, salt) {
  return createHash('sha256').update(`${salt}:${token}`).digest('hex')
}

export class McpService {
  constructor({ store, runner, durable, logger, config }) {
    this.store = store
    this.runner = runner
    this.durable = durable
    this.logger = logger
    this.config = config
    this.rate = new Map()
    this.state = () => {
      if (!store.state.mcp) store.state.mcp = { enabled: false, clients: [], conversations: {} }
      if (!store.state.mcp.clients) store.state.mcp.clients = []
      if (!store.state.mcp.conversations) store.state.mcp.conversations = {}
      return store.state.mcp
    }
  }

  publicConfig() {
    const mcp = this.state()
    return {
      enabled: Boolean(mcp.enabled),
      endpoint: '/bots-api/mcp',
      clients: mcp.clients.map(({ tokenHash, tokenSalt, ...client }) => client),
      conversations: Object.keys(mcp.conversations).length
    }
  }

  setEnabled(enabled) {
    this.state().enabled = Boolean(enabled)
    this.store.scheduleSave()
  }

  createClient({ name, botIds = ['*'], tools = ['*'] }) {
    const token = `mcp_${randomBytes(32).toString('base64url')}`
    const salt = randomBytes(16).toString('hex')
    const client = {
      id: uid('mcp'), name: String(name || 'Cliente MCP').slice(0, 100),
      botIds: Array.isArray(botIds) && botIds.length ? botIds : ['*'],
      tools: Array.isArray(tools) && tools.length ? tools : ['*'],
      tokenSalt: salt,
      tokenHash: hashToken(token, salt),
      createdAt: now(), lastUsedAt: null, requestCount: 0, revokedAt: null
    }
    this.state().clients.push(client)
    this.store.scheduleSave()
    return { client, token }
  }

  revokeClient(id) {
    const client = this.state().clients.find((item) => item.id === id)
    if (!client) return false
    client.revokedAt = now()
    this.store.scheduleSave()
    return true
  }

  authenticate(req) {
    const raw = String(req.headers.authorization ?? '')
    const token = raw.startsWith('Bearer ') ? raw.slice(7).trim() : ''
    if (!token) return null
    const client = this.state().clients.find((item) => !item.revokedAt && item.tokenHash && timingSafeEqual(Buffer.from(item.tokenHash), Buffer.from(hashToken(token, item.tokenSalt))))
    return client ?? null
  }

  botAllowed(client, botId) {
    return client.botIds.includes('*') || client.botIds.includes(botId)
  }

  toolAllowed(client, tool) {
    return client.tools.includes('*') || client.tools.includes(tool)
  }

  checkRate(client) {
    const item = this.rate.get(client.id) ?? { at: Math.floor(now() / 60000), count: 0 }
    const minute = Math.floor(now() / 60000)
    if (item.at !== minute) { item.at = minute; item.count = 0 }
    item.count += 1
    this.rate.set(client.id, item)
    return item.count <= 120
  }

  toolDefinitions() {
    const o = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false })
    return [
      { name: 'list_bots', description: 'Lista os bots permitidos para este cliente, com disponibilidade e execução atual.', inputSchema: o({}) },
      { name: 'get_bot', description: 'Informa descrição, modelo, status e execução atual de um bot permitido.', inputSchema: o({ botId: { type: 'string' } }, ['botId']) },
      { name: 'send_message', description: 'Envia uma mensagem a um bot, inicia uma execução em background e retorna rapidamente executionId + conversationId.', inputSchema: o({ botId: { type: 'string' }, message: { type: 'string' }, conversationId: { type: 'string' } }, ['botId', 'message']) },
      { name: 'get_execution', description: 'Consulta o estado de uma execução pelo executionId.', inputSchema: o({ executionId: { type: 'string' } }, ['executionId']) },
      { name: 'list_executions', description: 'Lista execuções recentes dos bots permitidos.', inputSchema: o({ botId: { type: 'string' }, limit: { type: 'number' } }) },
      { name: 'get_job', description: 'Consulta um job interbot pelo jobId.', inputSchema: o({ jobId: { type: 'string' } }, ['jobId']) },
      { name: 'list_jobs', description: 'Lista jobs recentes de uma execução.', inputSchema: o({ executionId: { type: 'string' }, limit: { type: 'number' } }) },
      { name: 'send_guidance', description: 'Adiciona uma orientação a uma execução em andamento, sem cancelar nem duplicar a tarefa.', inputSchema: o({ executionId: { type: 'string' }, message: { type: 'string' } }, ['executionId', 'message']) },
      { name: 'cancel_execution', description: 'Cancela uma execução permitida. Operação sensível.', inputSchema: o({ executionId: { type: 'string' } }, ['executionId']) },
      { name: 'get_messages', description: 'Lê o histórico da conversa MCP deste cliente.', inputSchema: o({ conversationId: { type: 'string' }, limit: { type: 'number' } }, ['conversationId']) },
      { name: 'get_result', description: 'Retorna o resultado e os entregáveis de uma execução concluída.', inputSchema: o({ executionId: { type: 'string' } }, ['executionId']) }
    ]
  }

  turnFor(client, executionId) {
    const turn = this.durable?.getTurn(executionId)
    if (!turn) return null
    if (!this.botAllowed(client, turn.botId)) return null
    if (turn.meta?.mcpClientId && turn.meta.mcpClientId !== client.id) return null
    return turn
  }

  executionView(turn) {
    if (!turn) return null
    return {
      executionId: turn.id,
      botId: turn.botId,
      status: turn.status,
      kind: turn.kind,
      step: turn.step,
      activity: turn.activity ?? null,
      startedAt: turn.startedAt,
      updatedAt: turn.updatedAt,
      endedAt: turn.endedAt,
      error: turn.error ?? null,
      result: turn.result ? truncate(turn.result, 4000) : null,
      jobId: turn.jobId,
      parentTurnId: turn.parentTurnId,
      conversationId: turn.meta?.conversationId ?? null
    }
  }

  async startMessage(client, { botId, message, conversationId }) {
    const bot = this.store.getBot(botId)
    if (!bot) throw new Error('bot não encontrado')
    if (!this.botAllowed(client, botId)) throw new Error('sem permissão para este bot')
    if (bot.paused) throw new Error('bot pausado')
    const text = String(message ?? '').trim()
    if (!text) throw new Error('mensagem vazia')
    const mcp = this.state()
    let conversation = conversationId ? mcp.conversations[conversationId] : null
    if (conversation && (conversation.clientId !== client.id || conversation.botId !== botId)) throw new Error('conversa não pertence a este cliente/bot')
    if (!conversation) {
      const id = uid('conv')
      conversation = { id, clientId: client.id, botId, messages: [], createdAt: now(), updatedAt: now() }
      mcp.conversations[id] = conversation
    }
    conversation.messages.push({ role: 'user', text: truncate(text, 8000), at: now() })
    conversation.updatedAt = now()
    const chatKey = chatKeyForBot(bot.id)
    const human = this.store.addMessage(defaultMessage({
      chatKey, botId: bot.id,
      author: { type: 'human', id: `mcp:${client.id}`, name: `MCP ${client.name}` },
      text, meta: { mcpClientId: client.id, conversationId: conversation.id }
    }))
    this.runner.emit({ type: 'message', message: human })
    const history = conversation.messages.slice(-20).map((item) => `${item.role === 'user' ? 'Cliente MCP' : bot.name}: ${item.text}`).join('\n')
    const prompt = `Conversa via MCP com ${bot.name}.\\nHISTÓRICO DESTA CONVERSA:\\n${history}\\n\\nResponda como ${bot.name}. Esta é uma execução em background; use as ferramentas normais quando precisar.`
    const turn = this.durable.createTurn({ botId, kind: 'mcp', chatKey, prompt, meta: { mcpClientId: client.id, conversationId: conversation.id, source: 'mcp' } })
    const promise = this.runner.runTurn(bot, { prompt, chatKey, kind: 'mcp', turnId: turn.id, threadId: `mcp:${conversation.id}` })
    void promise.then((result) => {
      const out = String(result?.text ?? '').trim()
      conversation.messages.push({ role: 'assistant', text: truncate(out, 8000), at: now(), executionId: turn.id })
      conversation.updatedAt = now()
      if (out) {
        const botMessage = this.store.addMessage(defaultMessage({
          chatKey, botId: bot.id,
          author: { type: 'bot', id: bot.id, name: bot.name },
          text: redact(out),
          attachments: result.artifact ? [{ kind: 'screenshot', artifact: result.artifact, url: `/bots-api/artifacts/${result.artifact}` }] : [],
          meta: { turnId: turn.id, executionId: turn.id, mcpClientId: client.id, conversationId: conversation.id }
        }))
        this.runner.emit({ type: 'message', message: botMessage })
      }
      this.store.scheduleSave()
    }).catch((error) => {
      conversation.messages.push({ role: 'system', text: `Falha: ${truncate(String(error?.message ?? error), 1000)}`, at: now() })
      this.store.scheduleSave()
    })
    this.store.scheduleSave()
    return { executionId: turn.id, conversationId: conversation.id, botId, status: 'queued', async: true }
  }

  async callTool(client, name, args = {}) {
    if (!this.toolAllowed(client, name)) throw new Error('ferramenta não permitida para este cliente')
    if (name === 'list_bots') {
      const bots = this.store.listBots().filter((bot) => this.botAllowed(client, bot.id)).map((bot) => ({
        id: bot.id, name: bot.name, description: bot.description, specialty: bot.description,
        paused: bot.paused, execution: this.runner.getExecution(bot.id)
      }))
      return { bots }
    }
    if (name === 'get_bot') {
      const bot = this.store.getBot(String(args.botId ?? ''))
      if (!bot || !this.botAllowed(client, bot.id)) throw new Error('bot não encontrado ou não permitido')
      return { id: bot.id, name: bot.name, description: bot.description, model: bot.model, permissions: bot.permissionLevel, autoLearn: bot.autoLearn, paused: bot.paused, execution: this.runner.getExecution(bot.id) }
    }
    if (name === 'send_message') return this.startMessage(client, { botId: String(args.botId ?? ''), message: args.message, conversationId: args.conversationId })
    if (name === 'get_execution' || name === 'get_result') {
      const turn = this.turnFor(client, String(args.executionId ?? ''))
      if (!turn) throw new Error('execução não encontrada ou não permitida')
      const base = this.executionView(turn)
      if (name === 'get_result') base.messages = this.store.getMessages(turn.chatKey ?? chatKeyForBot(turn.botId), 50).filter((message) => message.meta?.executionId === turn.id || message.meta?.turnId === turn.id)
      return base
    }
    if (name === 'list_executions') {
      const botId = args.botId ? String(args.botId) : null
      if (botId && !this.botAllowed(client, botId)) throw new Error('sem permissão para este bot')
      const turns = this.durable.listTurns({ botId: botId ?? undefined, limit: Math.min(100, Number(args.limit) || 30) })
        .filter((turn) => this.turnFor(client, turn.id))
        .map((turn) => this.executionView(turn))
      return { executions: turns }
    }
    if (name === 'get_job') {
      const job = this.durable.getJob(String(args.jobId ?? ''))
      if (!job || !this.botAllowed(client, job.fromBotId) || !this.botAllowed(client, job.toBotId)) throw new Error('job não encontrado ou não permitido')
      return job
    }
    if (name === 'list_jobs') {
      const turn = this.turnFor(client, String(args.executionId ?? ''))
      if (!turn) throw new Error('execução não encontrada ou não permitida')
      return { jobs: this.durable.listJobs({ limit: 100 }).filter((job) => job.parentTurnId === turn.id || job.turnId === turn.id) }
    }
    if (name === 'send_guidance') {
      const turn = this.turnFor(client, String(args.executionId ?? ''))
      if (!turn) throw new Error('execução não encontrada ou não permitida')
      const text = String(args.message ?? '').trim()
      if (!text) throw new Error('mensagem vazia')
      const guidance = this.durable.addGuidance(turn.id, text)
      return { ok: true, executionId: turn.id, guidance }
    }
    if (name === 'cancel_execution') {
      const turn = this.turnFor(client, String(args.executionId ?? ''))
      if (!turn) throw new Error('execução não encontrada ou não permitida')
      if (turn.meta?.mcpClientId && turn.meta.mcpClientId !== client.id) throw new Error('sem permissão para cancelar esta execução')
      const active = this.runner.cancelTurn(turn.botId, `cancelado via MCP por ${client.name}`, turn.id)
      return { ok: active, executionId: turn.id, status: this.durable.getTurn(turn.id)?.status }
    }
    if (name === 'get_messages') {
      const conversation = this.state().conversations[String(args.conversationId ?? '')]
      if (!conversation || conversation.clientId !== client.id) throw new Error('conversa não encontrada')
      return { conversationId: conversation.id, botId: conversation.botId, messages: conversation.messages.slice(-Math.min(100, Number(args.limit) || 50)) }
    }
    throw new Error('ferramenta desconhecida')
  }

  async rpc(client, request) {
    const id = request.id ?? null
    if (request.method === 'initialize') {
      return { jsonrpc: '2.0', id, result: { protocolVersion: PROTOCOL, capabilities: { tools: {}, resources: {}, prompts: {} }, serverInfo: { name: 'dsh-bots', version: '1.0.0' } } }
    }
    if (request.method === 'notifications/initialized' || request.method === 'notifications/cancelled') return null
    if (request.method === 'ping') return { jsonrpc: '2.0', id, result: {} }
    if (request.method === 'tools/list') {
      return { jsonrpc: '2.0', id, result: { tools: this.toolDefinitions().filter((tool) => this.toolAllowed(client, tool.name)) } }
    }
    if (request.method === 'tools/call') {
      const name = request.params?.name
      const args = request.params?.arguments ?? {}
      if (!name) return { jsonrpc: '2.0', id, error: { code: -32602, message: 'name ausente' } }
      try {
        const value = await this.callTool(client, name, args)
        return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(value, null, 2) }], structuredContent: value } }
      } catch (error) {
        return { jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text: String(error?.message ?? error) }] } }
      }
    }
    if (request.method === 'resources/list') {
      const bots = this.store.listBots().filter((bot) => this.botAllowed(client, bot.id))
      return { jsonrpc: '2.0', id, result: { resources: [
        { uri: 'dsh://bots', name: 'Bots disponíveis', mimeType: 'application/json' },
        ...bots.map((bot) => ({ uri: `dsh://bots/${bot.id}`, name: bot.name, mimeType: 'application/json' })),
        ...Object.values(this.state().conversations).filter((c) => c.clientId === client.id).slice(-20).map((c) => ({ uri: `dsh://conversations/${c.id}`, name: `Conversa ${c.id}`, mimeType: 'application/json' })),
        ...this.durable.listTurns({ limit: 20 }).filter((turn) => this.turnFor(client, turn.id)).map((turn) => ({ uri: `dsh://executions/${turn.id}`, name: `Execução ${turn.id}`, mimeType: 'application/json' }))
      ] } }
    }
    if (request.method === 'resources/read') {
      const uri = String(request.params?.uri ?? '')
      if (uri === 'dsh://bots') return { jsonrpc: '2.0', id, result: { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(this.store.listBots().filter((bot) => this.botAllowed(client, bot.id)).map((bot) => ({ id: bot.id, name: bot.name, description: bot.description, paused: bot.paused })), null, 2) }] } }
      if (uri.startsWith('dsh://bots/')) {
        const bot = this.store.getBot(uri.slice('dsh://bots/'.length))
        if (!bot || !this.botAllowed(client, bot.id)) return { jsonrpc: '2.0', id, error: { code: -32002, message: 'recurso não encontrado' } }
        return { jsonrpc: '2.0', id, result: { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify({ id: bot.id, name: bot.name, description: bot.description, personality: truncate(bot.personality, 2000), paused: bot.paused }, null, 2) }] } }
      }
      if (uri.startsWith('dsh://executions/')) {
        const turn = this.turnFor(client, uri.slice('dsh://executions/'.length))
        if (!turn) return { jsonrpc: '2.0', id, error: { code: -32002, message: 'recurso não encontrado' } }
        return { jsonrpc: '2.0', id, result: { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(this.executionView(turn), null, 2) }] } }
      }
      if (uri.startsWith('dsh://conversations/')) {
        const conversation = this.state().conversations[uri.slice('dsh://conversations/'.length)]
        if (!conversation || conversation.clientId !== client.id) return { jsonrpc: '2.0', id, error: { code: -32002, message: 'recurso não encontrado' } }
        return { jsonrpc: '2.0', id, result: { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(conversation, null, 2) }] } }
      }
      return { jsonrpc: '2.0', id, error: { code: -32002, message: 'recurso não encontrado' } }
    }
    if (request.method === 'prompts/list') {
      return { jsonrpc: '2.0', id, result: { prompts: [
        { name: 'atlas-production', description: 'Pede ao Atlas uma produção audiovisual e inicia uma execução MCP.', arguments: [{ name: 'request', required: true }] },
        { name: 'research', description: 'Pede ao Radar uma pesquisa com fontes.', arguments: [{ name: 'topic', required: true }] }
      ] } }
    }
    if (request.method === 'prompts/get') {
      const name = request.params?.name
      const args = request.params?.arguments ?? {}
      if (name === 'atlas-production') return { jsonrpc: '2.0', id, result: { description: 'Produção via Atlas', messages: [{ role: 'user', content: { type: 'text', text: `Use a ferramenta send_message no bot Atlas com a mensagem: ${args.request ?? ''}` } }] } }
      if (name === 'research') return { jsonrpc: '2.0', id, result: { description: 'Pesquisa via Radar', messages: [{ role: 'user', content: { type: 'text', text: `Use a ferramenta send_message no bot Radar com a mensagem: pesquise e resuma: ${args.topic ?? ''}` } }] } }
      return { jsonrpc: '2.0', id, error: { code: -32602, message: 'prompt não encontrado' } }
    }
    return { jsonrpc: '2.0', id, error: { code: -32601, message: 'método não encontrado' } }
  }

  async handle(req, res) {
    res.setHeader('access-control-allow-origin', '*')
    res.setHeader('access-control-allow-headers', 'authorization, content-type, mcp-session-id, mcp-protocol-version')
    res.setHeader('access-control-allow-methods', 'POST, GET, OPTIONS')
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return }
    const mcp = this.state()
    if (!mcp.enabled) return json(res, 403, { error: 'MCP desativado' })
    const client = this.authenticate(req)
    if (!client) return json(res, 401, { error: 'credencial MCP inválida' }, { 'www-authenticate': 'Bearer' })
    if (!this.checkRate(client)) return json(res, 429, { error: 'limite de requisições excedido' })
    if (req.method === 'GET') return json(res, 405, { error: 'use POST para JSON-RPC' })
    if (req.method !== 'POST') return json(res, 405, { error: 'método não permitido' })
    let body
    try { body = await readBody(req) } catch (error) { return json(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: String(error.message) } }) }
    client.lastUsedAt = now()
    client.requestCount = (client.requestCount ?? 0) + 1
    this.store.scheduleSave()
    const requests = Array.isArray(body) ? body : [body]
    const responses = []
    for (const request of requests) {
      try {
        const response = await this.rpc(client, request)
        if (response) responses.push(response)
      } catch (error) {
        responses.push({ jsonrpc: '2.0', id: request?.id ?? null, error: { code: -32603, message: String(error?.message ?? error) } })
      }
    }
    this.store.addAudit({ kind: 'mcp', botId: null, tool: requests.map((r) => r.method).join(','), args: { client: client.id }, risk: null, result: `${responses.length} resposta(s)` })
    if (responses.length === 0) { res.writeHead(202, { 'content-type': 'application/json' }); res.end(); return }
    return json(res, 200, Array.isArray(body) ? responses : responses[0])
  }
}
