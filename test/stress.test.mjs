import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { BotsStore, defaultBot, chatKeyForBot } from '../src/store.js'
import { DurableRuntime } from '../src/durable.js'
import { BotRunner } from '../src/agent-runner.js'

async function setup() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-bots-stress-'))
  const store = new BotsStore(root); await store.load()
  const durable = new DurableRuntime(root); await durable.load()
  return { root, store, durable }
}
function desktop() { return { withLock: async () => ({ release() {} }), touchLock() {}, releaseAll() {} } }
function runner(store, durable, ctx, config = {}) {
  return new BotRunner({ ctx, store, durable, desktop: desktop(), bus: { broadcast() {} }, config: { turnTimeoutMs: 10000, ...config }, confirmations: { request: async () => true, denyAll() {} }, logger: { info() {}, warn() {} } })
}
async function bot(store, name) {
  const b = defaultBot({ name, computerUse: false, limits: { maxSteps: 20, maxTokensHour: 999999, maxTokensDay: 999999 }, turnTimeoutMs: 10000 })
  store.upsertBot(b); return b
}
function echoCtx() {
  return { llm: { async *stream(options) {
    const text = String(options.messages?.[0]?.content?.[0]?.text ?? '')
    await new Promise((resolve) => setTimeout(resolve, 4))
    yield { type: 'block-end', block: { type: 'text', text: `ok:${text.slice(0, 40)}` } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  } }, get() { return null } }
}

test('20 turnos simultâneos em 5 bots concluem uma vez e sem mistura', async () => {
  const { root, store, durable } = await setup()
  const bots = await Promise.all(['A', 'B', 'C', 'D', 'E'].map((name) => bot(store, name)))
  const r = runner(store, durable, echoCtx())
  const jobs = []
  for (const b of bots) {
    for (let i = 0; i < 4; i += 1) jobs.push(r.runTurn(b, { prompt: `${b.name}-${i}`, chatKey: chatKeyForBot(b.id) }))
  }
  const results = await Promise.all(jobs)
  assert.equal(new Set(results.map((result) => result.turnId)).size, 20)
  assert.equal(durable.listTurns({ status: 'completed', limit: 100 }).length, 20)
  assert.equal([...r.queues.values()].reduce((sum, queue) => sum + queue.length, 0), 0)
  await durable.close(); await fs.rm(root, { recursive: true, force: true })
})

test('jobs encadeados entre três bots mantêm IDs e resultados isolados', async () => {
  const { root, store, durable } = await setup()
  const a = await bot(store, 'A'); const b = await bot(store, 'B'); const c = await bot(store, 'C')
  let calls = 0
  const ctx = { llm: { async *stream() {
    calls += 1
    yield { type: 'block-end', block: { type: 'text', text: `reply-${calls}` } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  } }, get() { return null } }
  const r = runner(store, durable, ctx)
  const j1 = await r.sendInterbot(a, b, 'um', { wait: false, autoContinue: false })
  const j2 = await r.sendInterbot(b, c, 'dois', { wait: false, autoContinue: false })
  const [r1, r2] = await Promise.all([r.waitJob(j1.jobId), r.waitJob(j2.jobId)])
  assert.equal(r1.status, 'completed'); assert.equal(r2.status, 'completed')
  assert.ok(r1.result); assert.ok(r2.result)
  assert.notEqual(r1.id, r2.id)
  assert.equal(durable.listJobs({ status: 'completed', limit: 10 }).length, 2)
  await durable.close(); await fs.rm(root, { recursive: true, force: true })
})

test('falha de ferramenta não retenta e fica registrada nos eventos', async () => {
  const { root, store, durable } = await setup()
  const b = await bot(store, 'Falha')
  const ctx = { llm: { async *stream(options) {
    const messages = options.messages ?? []
    if (messages.length <= 1) {
      yield { type: 'block-end', block: { type: 'tool-call', id: 'fail-call', name: 'read', arguments: JSON.stringify({ path: '/definitely/not/here.txt' }) } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
    } else {
      yield { type: 'block-end', block: { type: 'text', text: 'fim com erro de ferramenta' } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  } }, get() { return null } }
  const r = runner(store, durable, ctx)
  const result = await r.runTurn(b, { prompt: 'falhe', chatKey: chatKeyForBot(b.id) })
  assert.match(result.text, /erro/)
  const events = durable.listEvents({ turnId: result.turnId, limit: 100 })
  assert.ok(events.some((event) => event.type === 'tool.result' && event.data?.isError === true))
  assert.equal(events.filter((event) => event.type === 'tool.intent' && event.data?.toolCallId === 'fail-call').length, 1)
  await durable.close(); await fs.rm(root, { recursive: true, force: true })
})

test('reinícios repetidos não recriam um turno já concluído', async () => {
  const { root, store, durable } = await setup()
  const b = await bot(store, 'Restart')
  const r = runner(store, durable, echoCtx())
  const result = await r.runTurn(b, { prompt: 'once', chatKey: chatKeyForBot(b.id) })
  await durable.close()
  for (let i = 0; i < 3; i += 1) {
    const d = new DurableRuntime(root); await d.load(); d.markOrphans()
    const r2 = runner(store, d, echoCtx()); await r2.recover()
    await new Promise((resolve) => setTimeout(resolve, 30))
    assert.equal(d.listTurns({ status: 'completed', limit: 10 }).length, 1)
    assert.equal(d.listTurns({ limit: 10 }).length, 1)
    await d.close()
  }
  assert.equal(durable.listEvents({ turnId: result.turnId, limit: 10 }).some((event) => event.type === 'turn.completed'), true)
  await fs.rm(root, { recursive: true, force: true })
})

test('job encerrado não sobrevive como continuação automática após unload', async () => {
  const { root, store, durable } = await setup()
  const parent = await bot(store, 'Parent Crash')
  const worker = await bot(store, 'Worker Crash')
  const ctx = { llm: { async *stream(options) {
    const prompt = String(options.messages?.[0]?.content?.[0]?.text ?? '')
    if (prompt.includes('MENSAGEM DIRETA')) { yield { type: 'block-end', block: { type: 'text', text: 'worker ok' } }; yield { type: 'finish', reason: { kind: 'stop' } } }
    else { yield { type: 'block-end', block: { type: 'text', text: 'parent ok' } }; yield { type: 'finish', reason: { kind: 'stop' } } }
  } }, get() { return null } }
  const first = runner(store, durable, ctx)
  const parentTurn = await first.runTurn(parent, { prompt: 'inicial', chatKey: chatKeyForBot(parent.id) })
  const sent = await first.sendInterbot(parent, worker, 'delegar', { wait: false, parentTurnId: parentTurn.turnId })
  let job
  for (let i = 0; i < 100; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20))
    job = durable.getJob(sent.jobId)
    if (job?.continuationStatus === 'skipped') break
  }
  assert.equal(job.continuationStatus, 'skipped')
  assert.equal(job.continuationTurnId, null)
  await first.dispose()
  const reloaded = new DurableRuntime(root); await reloaded.load(); reloaded.markOrphans()
  const second = runner(store, reloaded, ctx)
  await second.recover()
  assert.equal(reloaded.listTurns({ limit: 100 }).filter((turn) => turn.kind === 'job-continuation').length, 0)
  await reloaded.close(); await fs.rm(root, { recursive: true, force: true })
})

test('limites 0 significam ilimitado de fato', async () => {
  const { root, store, durable } = await setup()
  const b = defaultBot({ name: 'Sem Limite', computerUse: false, limits: { maxSteps: 0, maxTokensHour: 0, maxTokensDay: 0 }, turnTimeoutMs: 20000 })
  assert.equal(b.limits.maxSteps, 0)
  assert.equal(b.limits.maxTokensHour, 0)
  store.upsertBot(b)
  let calls = 0
  const ctx = { llm: { async *stream() {
    calls += 1
    if (calls <= 26) {
      yield { type: 'block-end', block: { type: 'tool-call', id: `call-${calls}`, name: 'bash', arguments: JSON.stringify({ command: 'true' }) } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
    } else {
      yield { type: 'block-end', block: { type: 'text', text: 'fim' } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  } }, get() { return null } }
  const r = runner(store, durable, ctx)
  r.costs.set(b.id, { hourKey: Math.floor(Date.now()/3600000), hourTokens: 999999999, dayKey: new Date().toISOString().slice(0,10), dayTokens: 999999999 })
  assert.doesNotThrow(() => r.checkBudget(b))
  const result = await r.runTurn(b, { prompt: 'sem limite', chatKey: chatKeyForBot(b.id) })
  assert.equal(result.text, 'fim')
  assert.equal(calls, 27, 'o runner deve executar os 26 passos, não parar em 24')
  await durable.close(); await fs.rm(root, { recursive: true, force: true })
})

test('bot não consegue ler nem editar state.json/runtime.json de outros bots', async () => {
  const { root, store, durable } = await setup()
  const a = await bot(store, 'Intruso'); a.permissionLevel = 'root'; store.upsertBot(a)
  const b = await bot(store, 'Alvo')
  b.limits.maxSteps = 7; store.upsertBot(b)
  const r = runner(store, durable, echoCtx())
  const tools = r.buildTools(a)
  const args = { command: 'python3 - <<PY\nopen("/home/king/.dsh/bots/state.json","w").write("{}")\nPY' }
  const result = await r.executeTool(a, tools.get('bash'), args, null, 'chat', null)
  assert.equal(result.isError, true)
  assert.match(result.content.map((block) => block.text).join(' '), /Acesso bloqueado/)
  assert.equal(store.getBot(b.id).limits.maxSteps, 7)
  const write = await r.executeTool(a, tools.get('write'), { path: '/home/king/.dsh/bots/state.json', content: '{}' }, null, 'chat', null)
  assert.equal(write.isError, true)
  await durable.close(); await fs.rm(root, { recursive: true, force: true })
})

test('auto aprendizado registra erro, deduplica e injeta no prompt', async () => {
  const { root, store, durable } = await setup()
  const b = await bot(store, 'Aprendiz')
  b.autoLearn = true
  store.upsertBot(b)
  let mode = 'tool'
  const ctx = { llm: { async *stream(options) {
    if (mode === 'tool') {
      yield { type: 'block-end', block: { type: 'tool-call', id: 'read-missing', name: 'read', arguments: JSON.stringify({ path: '/nao/existe.txt' }) } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
      mode = 'final'
    } else {
      yield { type: 'block-end', block: { type: 'text', text: 'ok' } }
      yield { type: 'finish', reason: { kind: 'stop' } }
      mode = 'tool'
    }
  } }, get() { return null } }
  const r = runner(store, durable, ctx)
  const first = await r.runTurn(b, { prompt: 'teste', chatKey: chatKeyForBot(b.id) })
  let memories = store.getMemories(b.id)
  assert.equal(memories.filter((m) => m.source === 'auto-learn').length, 1)
  assert.match(memories.find((m) => m.source === 'auto-learn').text, /auto-aprendizado/)
  assert.match(r.systemPrompt(b, 'direct'), /auto-aprendizado/)
  await r.runTurn(b, { prompt: 'teste 2', chatKey: chatKeyForBot(b.id) })
  memories = store.getMemories(b.id)
  assert.equal(memories.filter((m) => m.source === 'auto-learn').length, 1, 'erro repetido não deve criar memória duplicada')
  assert.ok(memories.find((m) => m.source === 'auto-learn').hits >= 2)
  assert.ok(durable.listEvents({ limit: 200 }).some((event) => event.type === 'memory.auto_learn'))
  await durable.close(); await fs.rm(root, { recursive: true, force: true })
})

test('auto aprendizado desligado não registra nada', async () => {
  const { root, store, durable } = await setup()
  const b = await bot(store, 'Sem Aprendizado')
  b.autoLearn = false; store.upsertBot(b)
  const ctx = { llm: { async *stream() {
    yield { type: 'block-end', block: { type: 'tool-call', id: 'read-missing-2', name: 'read', arguments: JSON.stringify({ path: '/nao/existe-2.txt' }) } }
    yield { type: 'finish', reason: { kind: 'tool-calls' } }
  } }, get() { return null } }
  const r = runner(store, durable, ctx)
  await r.runTurn(b, { prompt: 'teste', chatKey: chatKeyForBot(b.id) })
  assert.equal(store.getMemories(b.id).filter((m) => m.source === 'auto-learn').length, 0)
  await durable.close(); await fs.rm(root, { recursive: true, force: true })
})

test('conversa durante execução responde sem reiniciar e registra orientação', async () => {
  const { root, store, durable } = await setup()
  const b = await bot(store, 'Conversa')
  let mainStartedResolve
  const mainStarted = new Promise((resolve) => { mainStartedResolve = resolve })
  const ctx = { llm: { async *stream(options) {
    if (String(options.system ?? '').includes('VOCÊ ESTÁ CONVERSANDO')) {
      yield { type: 'block-end', block: { type: 'text', text: 'Estou executando a etapa atual; a tarefa continua.' } }
      yield { type: 'finish', reason: { kind: 'stop' } }
      return
    }
    mainStartedResolve()
    await new Promise((resolve, reject) => {
      options.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
    })
    yield { type: 'block-end', block: { type: 'text', text: 'fim' } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  } }, get() { return null } }
  const r = runner(store, durable, ctx)
  const running = r.runTurn(b, { prompt: 'produza o vídeo', chatKey: chatKeyForBot(b.id) }).catch((error) => error)
  await Promise.race([mainStarted, new Promise((resolve) => setTimeout(resolve, 1000))])
  const exec = r.getExecution(b.id)
  assert.ok(exec)
  const turnId = exec.executionId
  const answer = await r.converseWhileBusy(b, { text: 'Você entendeu?', chatKey: chatKeyForBot(b.id) })
  assert.match(answer.text, /tarefa continua/i)
  assert.equal(r.getExecution(b.id).executionId, turnId, 'conversa não pode criar outra execução')
  await r.converseWhileBusy(b, { text: 'Mude a cor para azul', chatKey: chatKeyForBot(b.id) })
  assert.equal(durable.getTurn(turnId).guidance.length, 1, 'orientação deve ficar no turno principal')
  assert.equal(r.getExecution(b.id).executionId, turnId)
  r.stopTurn(b.id)
  await running
  await durable.close(); await fs.rm(root, { recursive: true, force: true })
})

test('estado de execução e heartbeat sobrevivem a novo load e detectam travamento', async () => {
  const { root, store, durable } = await setup()
  const b = await bot(store, 'Heartbeat')
  const turn = durable.createTurn({ botId: b.id, kind: 'direct', chatKey: chatKeyForBot(b.id), prompt: 'longo' })
  durable.updateTurn(turn.id, { status: 'running', startedAt: Date.now() - 60000, deadlineAt: Date.now() + 60000 })
  durable.updateActivity(turn.id, { phase: 'tool', label: 'Executando bash', tool: 'bash' })
  turn.activity.heartbeatAt = Date.now() - 300000
  await durable.flush()
  const reloaded = new DurableRuntime(root); await reloaded.load()
  const active = reloaded.activeTurn(b.id)
  assert.equal(active.id, turn.id)
  assert.ok(active.activity?.heartbeatAt)
  const r2 = runner(store, reloaded, echoCtx())
  assert.equal(r2.getExecution(b.id).stale, true)
  await reloaded.close(); await fs.rm(root, { recursive: true, force: true })
})

test('falha da conversa cai em resposta real de status e não derruba a tarefa', async () => {
  const { root, store, durable } = await setup()
  const b = await bot(store, 'Conversa Falha')
  let mainStartedResolve
  const mainStarted = new Promise((resolve) => { mainStartedResolve = resolve })
  const ctx = { llm: { async *stream(options) {
    if (String(options.system ?? '').includes('CONVERSANDO')) throw new Error('modelo indisponível')
    mainStartedResolve()
    await new Promise((resolve, reject) => options.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true }))
    yield { type: 'block-end', block: { type: 'text', text: 'fim' } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  } }, get() { return null } }
  const r = runner(store, durable, ctx)
  const running = r.runTurn(b, { prompt: 'tarefa', chatKey: chatKeyForBot(b.id) }).catch((error) => error)
  await Promise.race([mainStarted, new Promise((resolve) => setTimeout(resolve, 1000))])
  const before = r.getExecution(b.id)
  const answer = await r.converseWhileBusy(b, { text: 'Você ainda está fazendo?', chatKey: chatKeyForBot(b.id) })
  assert.match(answer.text, /tô nisso|continua|trabalhando/i)
  assert.equal(r.getExecution(b.id).executionId, before.executionId)
  assert.ok(store.state.audit.some((entry) => entry.kind === 'conversation-error'))
  r.stopTurn(b.id)
  await running
  await durable.close(); await fs.rm(root, { recursive: true, force: true })
})

test('send_file anexa o vídeo diretamente na conversa', async () => {
  const { root, store, durable } = await setup()
  const b = await bot(store, 'Arquivos')
  const file = path.join(root, 'demo.mp4')
  await fs.writeFile(file, Buffer.from('fake-video'))
  const r = runner(store, durable, echoCtx())
  const tools = r.buildTools(b)
  const result = await r.executeTool(b, tools.get('send_file'), { path: file, caption: 'Pronto' }, null, 'direct', null, null, null, chatKeyForBot(b.id))
  assert.equal(result.isError, false)
  const messages = store.getMessages(chatKeyForBot(b.id), 10)
  assert.equal(messages.length, 1)
  assert.equal(messages[0].attachments[0].mediaType, 'video/mp4')
  assert.match(messages[0].attachments[0].url, /^\/bots-api\/uploads\//)
  assert.equal(messages[0].text, 'Pronto')
  await durable.close(); await fs.rm(root, { recursive: true, force: true })
})

test('chat_reply fala no meio da tarefa e status_update muda o status real', async () => {
  const { root, store, durable } = await setup()
  const b = await bot(store, 'Fala')
  const turn = durable.createTurn({ botId: b.id, kind: 'direct', chatKey: chatKeyForBot(b.id), prompt: 'x' })
  durable.updateTurn(turn.id, { status: 'running', startedAt: Date.now() })
  const r = runner(store, durable, echoCtx())
  const tools = r.buildTools(b)
  assert.ok(tools.has('chat_reply'))
  assert.ok(tools.has('status_update'))
  const chat = await r.executeTool(b, tools.get('chat_reply'), { text: 'Tô olhando aqui.' }, null, 'direct', null, turn.id, 'call-chat', chatKeyForBot(b.id))
  assert.equal(chat.isError, false)
  const messages = store.getMessages(chatKeyForBot(b.id), 10)
  assert.equal(messages.at(-1).text, 'Tô olhando aqui.')
  assert.equal(messages.at(-1).meta.midTaskReply, true)
  const status = await r.executeTool(b, tools.get('status_update'), { text: 'Lendo o arquivo' }, null, 'direct', null, turn.id, 'call-status', chatKeyForBot(b.id))
  assert.equal(status.isError, false)
  assert.equal(durable.getTurn(turn.id).activity.label, 'Lendo o arquivo')
  await durable.close(); await fs.rm(root, { recursive: true, force: true })
})

test('“pare tudo” cancela a execução e não vira orientação', async () => {
  const { root, store, durable } = await setup()
  const b = await bot(store, 'Parar Tudo')
  let startedResolve
  const started = new Promise((resolve) => { startedResolve = resolve })
  const ctx = { llm: { async *stream(options) {
    if (String(options.system ?? '').includes('CONVERSANDO')) {
      yield { type: 'block-end', block: { type: 'text', text: 'ok' } }
      yield { type: 'finish', reason: { kind: 'stop' } }
      return
    }
    startedResolve()
    await new Promise((resolve, reject) => options.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true }))
  } }, get() { return null } }
  const r = runner(store, durable, ctx)
  const running = r.runTurn(b, { prompt: 'longo', chatKey: chatKeyForBot(b.id) }).catch((error) => error)
  await Promise.race([started, new Promise((resolve) => setTimeout(resolve, 1000))])
  const turnId = r.getExecution(b.id).executionId
  const answer = await r.converseWhileBusy(b, { text: 'pare tudo!', chatKey: chatKeyForBot(b.id) })
  assert.equal(r.killSwitch, true)
  assert.match(answer.text, /parei tudo/i)
  assert.equal(durable.getTurn(turnId).guidance.length, 0)
  await running
  await durable.close(); await fs.rm(root, { recursive: true, force: true })
})

test('write_many grava 10 arquivos em uma chamada e run_script gera arquivo', async () => {
  const { root, store, durable } = await setup()
  const b = await bot(store, 'Gerador')
  const r = runner(store, durable, echoCtx())
  const tools = r.buildTools(b)
  const files = Object.fromEntries(Array.from({length:10},(_,i)=>[`saida/f${i}.txt`,`linha ${i}`]))
  const written = await r.executeTool(b, tools.get('write_many'), { files }, null, 'direct', null)
  assert.equal(written.isError, false)
  assert.match(written.content[0].text, /Gravados 10 arquivo/)
  for (let i=0;i<10;i++) assert.equal(await fs.readFile(path.join(root,'workspaces/shared/saida',`f${i}.txt`),'utf8'), `linha ${i}`)
  const script = await r.executeTool(b, tools.get('run_script'), { language:'bash', script:'mkdir -p gerado && printf "ok" > gerado/a.txt' }, null, 'direct', null)
  assert.equal(script.isError, false)
  assert.match(script.content[0].text, /gerado\/a\.txt/)
  await durable.close(); await fs.rm(root, { recursive: true, force: true })
})

test('soft cap encerra com marcador e grava métrica', async () => {
  const { root, store, durable } = await setup()
  const b = await bot(store, 'Cap')
  let calls=0
  const ctx={llm:{async *stream(){calls++; if(calls<=3){yield {type:'block-end',block:{type:'tool-call',id:`c${calls}`,name:'bash',arguments:JSON.stringify({command:'true'})}};yield {type:'finish',reason:{kind:'tool-calls'}}}else{yield {type:'block-end',block:{type:'text',text:'PRONTO'}};yield {type:'finish',reason:{kind:'stop'}}}}},get(){return null}}
  const r=runner(store,durable,ctx,{turnSoftCap:3})
  const result=await r.runTurn(b,{prompt:'x',chatKey:chatKeyForBot(b.id)})
  assert.equal(result.softCapped,true)
  assert.match(result.text,/PRONTO/)
  const lines=(await fs.readFile(path.join(root,'metricas.jsonl'),'utf8')).trim().split('\n')
  const metric=JSON.parse(lines.at(-1))
  assert.equal(metric.turnId,result.turnId)
  assert.equal(metric.levelUsed,3)
  await durable.close(); await fs.rm(root,{recursive:true,force:true})
})

test('job vazio falha e contrato OK é validado por bytes/md5', async () => {
  const { root, store, durable } = await setup()
  const b = await bot(store, 'Contrato')
  const r = runner(store, durable, echoCtx())
  const empty = await r.validateInterbotReply('')
  assert.equal(empty.ok, false)
  const partial = await r.validateInterbotReply('PARCIAL faltou index.html')
  assert.equal(partial.ok, false)
  const file = path.join(root, 'workspaces/shared/ok.txt')
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, 'abc')
  const md5 = createHash('md5').update('abc').digest('hex')
  const valid = await r.validateInterbotReply(`OK ok.txt 3 ${md5}`, { expectArtifact: true })
  assert.equal(valid.ok, true)
  const missing = await r.validateInterbotReply('Feito, só texto', { expectArtifact: true })
  assert.equal(missing.ok, false)
  assert.equal(r.isTerminalDelivery('STATUS DONE'), true)
  await durable.close(); await fs.rm(root, { recursive: true, force: true })
})

test('especialista root não pede aprovação humana para ação destrutiva; recebe bloqueio do gestor', async () => {
  const { root, store, durable } = await setup()
  const b = await bot(store, 'Especialista')
  b.permissionLevel = 'root'; b.canManage = false; store.upsertBot(b)
  const r = runner(store, durable, echoCtx())
  const tools = r.buildTools(b)
  const outcome = await r.executeTool(b, tools.get('bash'), { command: 'rm -rf /tmp/dsh-nao-existe' }, null, 'direct', null)
  assert.equal(outcome.isError, true)
  assert.match(outcome.content[0].text, /bloqueada para especialista/i)
  await durable.close(); await fs.rm(root, { recursive: true, force: true })
})

test('resultado de job volta ao turno pai sem criar turno novo', async () => {
  const { root, store, durable } = await setup()
  const b = await bot(store, 'Pai')
  const parent = durable.createTurn({ botId: b.id, kind: 'direct', chatKey: chatKeyForBot(b.id), prompt: 'x' })
  durable.updateTurn(parent.id, { status: 'running', startedAt: Date.now() })
  const job = durable.createJob({ fromBotId: b.id, fromName: b.name, toBotId: b.id, toName: b.name, text: 'x', wait: false, parentTurnId: parent.id, autoContinue: true })
  durable.updateJob(job.id, { status: 'completed', result: 'resultado do especialista', completedAt: Date.now() })
  const r = runner(store, durable, echoCtx())
  const before = durable.listTurns({ limit: 100 }).length
  await r.maybeContinueJob(durable.getJob(job.id))
  assert.equal(durable.listTurns({ limit: 100 }).length, before)
  assert.match(durable.getTurn(parent.id).guidance.at(-1).text, /resultado do especialista/)
  await durable.close(); await fs.rm(root, { recursive: true, force: true })
})

test('contrato resolve path relativo ao projeto e aceita bytes divergentes se md5 bate', async () => {
  const { root, store, durable } = await setup()
  const b = await bot(store, 'Contrato Path')
  const file = path.join(root, 'workspaces/shared/projetos/p1/entrega/a.txt')
  await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, 'abc')
  const md5 = createHash('md5').update('abc').digest('hex')
  const r = runner(store, durable, echoCtx())
  const result = await r.validateInterbotReply(`OK entrega/a.txt 3008 ${md5}`, { expectArtifact: true })
  assert.equal(result.ok, true)
  assert.equal(result.contract.path, file)
  await durable.close(); await fs.rm(root, { recursive: true, force: true })
})

test('fila de job por especialista e stop cancela job/continuation enfileirado', async () => {
  const { root, store, durable } = await setup()
  const parent = await bot(store, 'Pai Fila')
  const worker = await bot(store, 'Worker Fila')
  const r = runner(store, durable, echoCtx())
  const live = durable.createJob({ fromBotId: parent.id, fromName: parent.name, toBotId: worker.id, toName: worker.name, text: 'x', wait: false, parentTurnId: null, autoContinue: true })
  durable.updateJob(live.id, { status: 'queued' })
  const second = await r.sendInterbot(parent, worker, 'outro')
  assert.ok(second.jobId)
  assert.ok([live.id, second.jobId].every((id) => durable.getJob(id)))
  r.stopTurn(worker.id)
  assert.equal(durable.getJob(live.id).status, 'cancelled')
  assert.equal(durable.getJob(live.id).continuationStatus, 'cancelled')
  assert.equal(durable.getJob(second.jobId).status, 'cancelled')
  await durable.close(); await fs.rm(root, { recursive: true, force: true })
})

test('gestor ocupado nunca perde mensagem: resposta vazia vira fallback', async () => {
  const { root, store, durable } = await setup()
  const b = await bot(store, 'Gestor Flow'); b.canManage = true; store.upsertBot(b)
  let release
  const started = new Promise((resolve) => { release = resolve })
  const ctx = { llm: { async *stream(options) {
    if (String(options.system ?? '').includes('CONVERSANDO')) { yield { type: 'finish', reason: { kind: 'stop' } }; return }
    release(); await new Promise((resolve, reject) => options.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true }))
  } }, get() { return null } }
  const r = runner(store, durable, ctx)
  const running = r.runTurn(b, { prompt: 'longo', chatKey: chatKeyForBot(b.id) }).catch((error) => error)
  await Promise.race([started, new Promise((resolve) => setTimeout(resolve, 1000))])
  const answer = await r.converseWhileBusy(b, { text: 'e aí?', chatKey: chatKeyForBot(b.id) })
  assert.ok(answer?.text?.trim(), 'mensagem do gestor precisa de resposta mesmo com modelo vazio')
  r.stopTurn(b.id); await running
  await durable.close(); await fs.rm(root, { recursive: true, force: true })
})

test('send_bot_message resolve id, slug, nome exato e prefixo; inválido lista válidos', async () => {
  const { root, store, durable } = await setup()
  const vox = await bot(store, 'VOX — VOZ, NARRAÇÃO E SINCRONIZAÇÃO')
  const atlas = await bot(store, 'ATLAS — PRODUTOR E ORQUESTRADOR')
  const r = runner(store, durable, echoCtx())
  assert.equal(r.botByName(vox.id)?.id, vox.id)
  assert.equal(r.botByName('Vox — voz e narração')?.id, vox.id)
  assert.equal(r.botByName('vox')?.id, vox.id)
  assert.equal(r.botByName('VOX — VOZ, NARRAÇÃO E SINCRONIZAÇÃO')?.id, vox.id)
  assert.equal(r.botByName('atlas')?.id, atlas.id)
  assert.equal(r.botByName('inexistente-z'), null)
  const tools = r.buildTools(atlas)
  const invalid = await r.executeTool(atlas, tools.get('send_bot_message'), { to: 'inexistente-z', text: 'x' }, null, 'direct', null)
  assert.equal(invalid.isError, true)
  assert.match(invalid.content[0].text, /bot não encontrado.*Válidos/)
  await durable.close(); await fs.rm(root, { recursive: true, force: true })
})
