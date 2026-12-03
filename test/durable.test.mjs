import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { BotsStore, defaultBot, chatKeyForBot } from '../src/store.js'
import { DurableRuntime } from '../src/durable.js'
import { BotRunner } from '../src/agent-runner.js'
import { ConfirmationQueue } from '../src/policies.js'

async function setup() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-bots-test-'))
  const store = new BotsStore(root)
  await store.load()
  const durable = new DurableRuntime(root)
  await durable.load()
  return { root, store, durable }
}

function fakeDesktop() {
  return {
    started: true,
    holder: null,
    withLock: async () => ({ release() {}, touch() {} }),
    touchLock() {},
    releaseAll() {},
    state() { return { available: true } }
  }
}

function fakeBus() { return { broadcast() {} } }

function fakeConfirmations() {
  return { request: async () => true, denyAll() {} }
}

function makeRunner({ store, durable, ctx, config = {} }) {
  return new BotRunner({
    ctx, store, durable, desktop: fakeDesktop(), bus: fakeBus(),
    config: { turnTimeoutMs: 5000, ...config },
    confirmations: fakeConfirmations(), logger: { info() {}, warn() {} }
  })
}

function fastCtx() {
  let calls = 0
  return {
    llm: {
      async *stream(options) {
        calls += 1
        if (calls === 1) {
          yield { type: 'block-end', block: { type: 'text', text: 'vou executar' } }
          yield { type: 'block-end', block: { type: 'tool-call', id: 'call-1', name: 'bash', arguments: JSON.stringify({ command: 'printf ok' }) } }
          yield { type: 'finish', reason: { kind: 'tool-calls' } }
        } else {
          yield { type: 'block-end', block: { type: 'text', text: `final-${calls}` } }
          yield { type: 'finish', reason: { kind: 'stop' } }
        }
      }
    },
    get() { return null }
  }
}

async function addBot(store, overrides = {}) {
  const bot = defaultBot({
    name: 'Test Bot',
    computerUse: false,
    limits: { maxSteps: 20, maxTokensHour: 999999, maxTokensDay: 999999 },
    turnTimeoutMs: 5000,
    ...overrides
  })
  store.upsertBot(bot)
  return bot
}

test('turn executa, grava trace/turnId e conclui no journal', async () => {
  const { root, store, durable } = await setup()
  const bot = await addBot(store)
  const runner = makeRunner({ store, durable, ctx: fastCtx() })
  const result = await runner.runTurn(bot, { prompt: 'faça algo', chatKey: chatKeyForBot(bot.id) })
  assert.equal(result.text, 'final-2')
  assert.ok(result.turnId)
  const turn = durable.getTurn(result.turnId)
  assert.equal(turn.status, 'completed')
  assert.ok(turn.trace?.steps?.some((step) => step.type === 'tool'))
  await durable.close()
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
})

test('interbot retorna jobId, conclui por job e não exige polling do agente', async () => {
  const { root, store, durable } = await setup()
  const from = await addBot(store, { name: 'From' })
  const to = await addBot(store, { name: 'To' })
  const ctx = {
    llm: {
      async *stream(options) {
        const direct = String(options.messages?.[0]?.content?.[0]?.text ?? '').includes('MENSAGEM DIRETA')
        yield { type: 'block-end', block: { type: 'text', text: direct ? 'resposta do job' : 'ok' } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      }
    },
    get() { return null }
  }
  const runner = makeRunner({ store, durable, ctx })
  const sent = await runner.sendInterbot(from, to, 'olá', { wait: false })
  assert.match(sent.jobId, /^job-/)
  const job = await runner.waitJob(sent.jobId, { timeoutMs: 5000 })
  assert.equal(job.status, 'completed')
  assert.equal(job.result, 'resposta do job')
  assert.equal(durable.getJob(sent.jobId).status, 'completed')
  await durable.close()
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
})

test('aprovação é persistida e atualizada', async () => {
  const { root, store, durable } = await setup()
  const bot = await addBot(store)
  const queue = new ConfirmationQueue({ store, durable, emit() {}, logger: { warn() {} }, timeoutMs: 5000 })
  const pending = queue.request({ bot, tool: 'bash', args: { command: 'x' }, reason: 'system_config', turnId: 'turn-test' })
  await new Promise((resolve) => setTimeout(resolve, 40))
  const before = durable.listApprovals({ status: 'pending' })
  assert.equal(before.length, 1)
  assert.equal(before[0].turnId, 'turn-test')
  queue.resolve(before[0].id, true)
  assert.equal(await pending, true)
  const after = durable.getApproval(before[0].id)
  assert.equal(after.status, 'approved')
  await durable.close()
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
})

test('turno interrompido por unload deixa checkpoint e é retomado pelo próximo runner', async () => {
  const { root, store, durable } = await setup()
  const bot = await addBot(store, { name: 'Resume Bot' })
  let phase = 0
  const ctx = {
    llm: {
      async *stream(options) {
        phase += 1
        if (phase === 1) {
          yield { type: 'block-end', block: { type: 'tool-call', id: 'call-1', name: 'bash', arguments: JSON.stringify({ command: 'printf first' }) } }
          yield { type: 'finish', reason: { kind: 'tool-calls' } }
          return
        }
        if (phase === 2) {
          await new Promise((resolve, reject) => {
            const signal = options.signal
            if (!signal) return resolve()
            if (signal.aborted) return reject(new Error('aborted'))
            signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
          })
        }
        yield { type: 'block-end', block: { type: 'text', text: `resumed-${options.messages.length}` } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      }
    },
    get() { return null }
  }
  const first = makeRunner({ store, durable, ctx })
  const running = first.runTurn(bot, { prompt: 'tarefa longa', chatKey: chatKeyForBot(bot.id) }).catch((error) => error)
  let checkpointed
  for (let i = 0; i < 100; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20))
    const turn = durable.listTurns({ botId: bot.id, limit: 1 })[0]
    if (turn?.checkpoint?.phase === 'between_steps' && turn?.checkpoint?.step >= 1) { checkpointed = turn; break }
  }
  assert.ok(checkpointed, 'checkpoint entre etapas deveria existir')
  await first.dispose()
  await running
  const recoveredDurable = new DurableRuntime(root)
  await recoveredDurable.load()
  recoveredDurable.markOrphans()
  const second = makeRunner({ store, durable: recoveredDurable, ctx })
  await second.recover()
  let completed
  for (let i = 0; i < 100; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20))
    completed = recoveredDurable.listTurns({ botId: bot.id, limit: 1 }).find((turn) => turn.status === 'completed')
    if (completed) break
  }
  assert.ok(completed, 'turno deveria ser retomado e concluído')
  assert.match(completed.result ?? '', /resumed-/)
  await recoveredDurable.close()
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
})

test('stop cancela o turno ativo e os turnos ainda na fila', async () => {
  const { root, store, durable } = await setup()
  const bot = await addBot(store, { name: 'Queue Bot' })
  let releaseFirst
  const ctx = {
    llm: {
      async *stream(options) {
        const text = String(options.messages?.[0]?.content?.[0]?.text ?? '')
        if (text.includes('hangs')) {
          await new Promise((resolve, reject) => {
            releaseFirst = resolve
            options.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
          })
        }
        yield { type: 'block-end', block: { type: 'text', text: 'done' } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      }
    },
    get() { return null }
  }
  const runner = makeRunner({ store, durable, ctx })
  const a = runner.runTurn(bot, { prompt: 'hangs', chatKey: chatKeyForBot(bot.id) }).catch((error) => error)
  const b = runner.runTurn(bot, { prompt: 'second', chatKey: chatKeyForBot(bot.id) }).catch((error) => error)
  await new Promise((resolve) => setTimeout(resolve, 50))
  assert.equal(durable.listTurns({ botId: bot.id, status: 'queued' }).length, 1)
  runner.stopTurn(bot.id)
  releaseFirst?.()
  await a
  const second = await b
  assert.ok(second instanceof Error)
  const cancelled = durable.listTurns({ botId: bot.id, status: 'cancelled' })
  assert.equal(cancelled.length, 2, 'turno ativo e turno em fila devem ser cancelados')
  await durable.close()
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
})

test('duas execuções simultâneas de bots diferentes não misturam estados', async () => {
  const { root, store, durable } = await setup()
  const a = await addBot(store, { name: 'A' })
  const b = await addBot(store, { name: 'B' })
  const ctx = {
    llm: {
      async *stream(options) {
        const label = String(options.messages?.[0]?.content?.[0]?.text ?? '')
        await new Promise((resolve) => setTimeout(resolve, 30))
        yield { type: 'block-end', block: { type: 'text', text: `result:${label}` } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      }
    },
    get() { return null }
  }
  const runner = makeRunner({ store, durable, ctx })
  const [ra, rb] = await Promise.all([
    runner.runTurn(a, { prompt: 'alpha', chatKey: chatKeyForBot(a.id) }),
    runner.runTurn(b, { prompt: 'beta', chatKey: chatKeyForBot(b.id) })
  ])
  assert.equal(ra.text, 'result:alpha')
  assert.equal(rb.text, 'result:beta')
  assert.equal(durable.listTurns({ botId: a.id, status: 'completed' }).length, 1)
  assert.equal(durable.listTurns({ botId: b.id, status: 'completed' }).length, 1)
  await durable.close()
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
})

test('unload preserva turno em fila e recupera os dois no próximo boot', async () => {
  const { root, store, durable } = await setup()
  const bot = await addBot(store, { name: 'Recover Queue' })
  let phase = 0
  const ctx = {
    llm: {
      async *stream(options) {
        const text = String(options.messages?.[0]?.content?.[0]?.text ?? '')
        if (text.includes('hang') && phase === 0) {
          phase = 1
          await new Promise((resolve, reject) => {
            options.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
          })
        }
        yield { type: 'block-end', block: { type: 'text', text: `ok:${text}` } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      }
    },
    get() { return null }
  }
  const first = makeRunner({ store, durable, ctx })
  const a = first.runTurn(bot, { prompt: 'hang', chatKey: chatKeyForBot(bot.id) }).catch((error) => error)
  const b = first.runTurn(bot, { prompt: 'queued', chatKey: chatKeyForBot(bot.id) }).catch((error) => error)
  await new Promise((resolve) => setTimeout(resolve, 50))
  await first.dispose()
  await Promise.all([a, b])
  const recoveredDurable = new DurableRuntime(root)
  await recoveredDurable.load()
  recoveredDurable.markOrphans()
  const second = makeRunner({ store, durable: recoveredDurable, ctx })
  await second.recover()
  for (let i = 0; i < 100; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20))
    const turns = recoveredDurable.listTurns({ botId: bot.id, limit: 5 })
    if (turns.length >= 2 && turns.every((turn) => turn.status === 'completed')) break
  }
  const turns = recoveredDurable.listTurns({ botId: bot.id, limit: 5 })
  assert.equal(turns.filter((turn) => turn.status === 'completed').length, 2)
  await recoveredDurable.close()
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
})

test('cancelJob cancela o turno dependente', async () => {
  const { root, store, durable } = await setup()
  const from = await addBot(store, { name: 'From' })
  const to = await addBot(store, { name: 'To' })
  const ctx = {
    llm: {
      async *stream(options) {
        const direct = String(options.messages?.[0]?.content?.[0]?.text ?? '').includes('MENSAGEM DIRETA')
        if (direct) {
          await new Promise((resolve, reject) => {
            options.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
          })
        }
        yield { type: 'block-end', block: { type: 'text', text: 'ok' } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      }
    },
    get() { return null }
  }
  const runner = makeRunner({ store, durable, ctx })
  const sent = await runner.sendInterbot(from, to, 'cancel me', { wait: false })
  await new Promise((resolve) => setTimeout(resolve, 40))
  assert.equal(runner.getJob(sent.jobId).status, 'running')
  assert.equal(runner.cancelJob(sent.jobId, 'test cancel'), true)
  const job = await runner.waitJob(sent.jobId, { timeoutMs: 2000 }).catch(() => runner.getJob(sent.jobId))
  assert.equal(job.status, 'cancelled')
  const turns = durable.listTurns({ botId: to.id, limit: 3 })
  assert.ok(turns.some((turn) => ['cancelled', 'failed', 'interrupted'].includes(turn.status)))
  await durable.close()
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
})

test('approval timeout deixa registro durável', async () => {
  const { root, store, durable } = await setup()
  const bot = await addBot(store)
  const queue = new ConfirmationQueue({ store, durable, emit() {}, logger: { warn() {} }, timeoutMs: 50 })
  const result = await queue.request({ bot, tool: 'bash', args: {}, reason: 'system_config', turnId: 'turn-timeout' })
  assert.equal(result, false)
  const approval = durable.listApprovals({ limit: 10 })[0]
  assert.equal(approval.status, 'denied')
  assert.match(approval.result, /timeout/)
  await durable.close()
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
})

test('aprovação continua no journal depois de um novo load', async () => {
  const { root, store, durable } = await setup()
  const bot = await addBot(store)
  const queue = new ConfirmationQueue({ store, durable, emit() {}, logger: { warn() {} }, timeoutMs: 5000 })
  const pending = queue.request({ bot, tool: 'bash', args: { command: 'x' }, reason: 'system_config', turnId: 'turn-reload' })
  await new Promise((resolve) => setTimeout(resolve, 30))
  const id = durable.listApprovals({ limit: 1 })[0].id
  await durable.close()
  const reloaded = new DurableRuntime(root)
  await reloaded.load()
  assert.equal(reloaded.getApproval(id).status, 'pending')
  queue.resolve(id, false)
  await pending
  await reloaded.close()
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
})

test('fila por bot tem limite explícito e não cresce sem controle', async () => {
  const { root, store, durable } = await setup()
  const bot = await addBot(store, { name: 'Limited' })
  const ctx = { llm: { async *stream(options) {
    await new Promise((resolve, reject) => {
      options.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
    })
  } }, get() { return null } }
  const runner = makeRunner({ store, durable, ctx, config: { maxQueuedTurnsPerBot: 1 } })
  const active = runner.runTurn(bot, { prompt: 'active', chatKey: chatKeyForBot(bot.id) }).catch((error) => error)
  const queued = runner.runTurn(bot, { prompt: 'queued', chatKey: chatKeyForBot(bot.id) }).catch((error) => error)
  await new Promise((resolve) => setTimeout(resolve, 30))
  const rejected = await runner.runTurn(bot, { prompt: 'overflow', chatKey: chatKeyForBot(bot.id) }).catch((error) => error)
  assert.match(rejected.message, /fila do bot cheia/)
  runner.stopTurn(bot.id)
  await Promise.all([active, queued])
  await durable.close()
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
})

test('interrupção durante ferramenta não auto-retoma efeito incerto', async () => {
  const { root, store, durable } = await setup()
  const bot = await addBot(store, { name: 'Tool In Flight' })
  const ctx = {
    llm: {
      async *stream() {
        yield { type: 'block-end', block: { type: 'tool-call', id: 'slow-1', name: 'bash', arguments: JSON.stringify({ command: 'sleep 10' }) } }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
      }
    },
    get() { return null }
  }
  const first = makeRunner({ store, durable, ctx })
  const running = first.runTurn(bot, { prompt: 'leva tempo', chatKey: chatKeyForBot(bot.id) }).catch((error) => error)
  for (let i = 0; i < 100; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20))
    const current = durable.listTurns({ botId: bot.id, limit: 1 })[0]
    if (current?.checkpoint?.phase === 'tool_in_flight') break
  }
  await first.dispose()
  await running
  const reloaded = new DurableRuntime(root)
  await reloaded.load()
  reloaded.markOrphans()
  const second = makeRunner({ store, durable: reloaded, ctx })
  await second.recover()
  await new Promise((resolve) => setTimeout(resolve, 80))
  const turns = reloaded.listTurns({ botId: bot.id, limit: 5 })
  const turn = turns[0]
  assert.equal(turn.status, 'interrupted')
  assert.match(turn.error ?? '', /inseguro|revis/i)
  await reloaded.close()
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
})

test('mesmo toolCallId não executa efeito duas vezes', async () => {
  const { root, store, durable } = await setup()
  const bot = await addBot(store, { name: 'Idempotent' })
  const calls = [
    { type: 'block-end', block: { type: 'tool-call', id: 'same-call', name: 'bash', arguments: JSON.stringify({ command: 'printf x' }) } },
    { type: 'block-end', block: { type: 'tool-call', id: 'same-call', name: 'bash', arguments: JSON.stringify({ command: 'printf x' }) } }
  ]
  let modelCalls = 0
  const ctx = {
    llm: {
      async *stream() {
        modelCalls += 1
        if (modelCalls === 1) {
          for (const call of calls) yield call
          yield { type: 'finish', reason: { kind: 'tool-calls' } }
        } else {
          yield { type: 'block-end', block: { type: 'text', text: 'ok' } }
          yield { type: 'finish', reason: { kind: 'stop' } }
        }
      }
    },
    get() { return null }
  }
  const runner = makeRunner({ store, durable, ctx })
  const result = await runner.runTurn(bot, { prompt: 'idempotência', chatKey: chatKeyForBot(bot.id) })
  assert.equal(result.text, 'ok')
  const turn = durable.getTurn(result.turnId)
  const toolEvents = durable.listEvents({ turnId: turn.id, limit: 100 }).filter((event) => event.type === 'tool.result')
  assert.equal(toolEvents.length, 1, 'a segunda chamada com o mesmo callId deve usar cache')
  await durable.close()
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
})

test('aprovação pendente é restaurada e reutilizada sem duplicar pedido', async () => {
  const { root, store, durable } = await setup()
  const bot = await addBot(store, { name: 'Approval Resume' })
  const first = new ConfirmationQueue({ store, durable, emit() {}, logger: { warn() {} }, timeoutMs: 5000 })
  const pending = first.request({ bot, tool: 'bash', args: {}, reason: 'system_config', turnId: 'turn-approval-resume', toolCallId: 'call-approval' })
  await new Promise((resolve) => setTimeout(resolve, 30))
  const approvalId = durable.listApprovals({ limit: 1 })[0].id
  await durable.close()
  const reloaded = new DurableRuntime(root)
  await reloaded.load()
  const second = new ConfirmationQueue({ store, durable: reloaded, emit() {}, logger: { warn() {} }, timeoutMs: 5000 })
  assert.equal(second.restore(), 1)
  assert.equal(second.list().length, 1)
  second.resolve(approvalId, true)
  assert.equal(reloaded.listApprovals({ limit: 10 }).length, 1, 'não pode criar uma segunda aprovação')
  assert.equal(reloaded.getApproval(approvalId).status, 'approved')
  // O turno retomado reutiliza a aprovação já concedida.
  assert.equal(await second.request({ bot, tool: 'bash', args: {}, reason: 'system_config', turnId: 'turn-approval-resume', toolCallId: 'call-approval' }), true)
  assert.equal(reloaded.listApprovals({ limit: 10 }).length, 1)
  first.resolve(approvalId, true)
  assert.equal(await pending, true)
  await reloaded.close()
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
})

test('conclusão de job retoma automaticamente o bot que delegou', async () => {
  const { root, store, durable } = await setup()
  const parent = await addBot(store, { name: 'Parent' })
  const worker = await addBot(store, { name: 'Worker' })
  let parentCalls = 0
  const ctx = {
    llm: {
      async *stream(options) {
        const prompt = String(options.messages?.[0]?.content?.[0]?.text ?? '')
        if (prompt.includes('CONTINUAÇÃO AUTOMÁTICA')) {
          yield { type: 'block-end', block: { type: 'text', text: 'continuado' } }
          yield { type: 'finish', reason: { kind: 'stop' } }
        } else if (prompt.includes('MENSAGEM DIRETA')) {
          yield { type: 'block-end', block: { type: 'text', text: 'resposta do worker' } }
          yield { type: 'finish', reason: { kind: 'stop' } }
        } else {
          parentCalls += 1
          yield { type: 'block-end', block: { type: 'text', text: 'pai inicial' } }
          yield { type: 'finish', reason: { kind: 'stop' } }
        }
      }
    },
    get() { return null }
  }
  const runner = makeRunner({ store, durable, ctx })
  const parentTurn = await runner.runTurn(parent, { prompt: 'trabalho inicial', chatKey: chatKeyForBot(parent.id) })
  const sent = await runner.sendInterbot(parent, worker, 'faça a parte', { wait: false, parentTurnId: parentTurn.turnId })
  assert.ok(sent.jobId)
  let job
  for (let i = 0; i < 100; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20))
    job = durable.getJob(sent.jobId)
    if (job?.continuationStatus === 'completed' || job?.continuationStatus === 'failed') break
  }
  assert.equal(job.continuationStatus, 'completed')
  assert.ok(job.continuationTurnId)
  const parentMessages = store.getMessages(chatKeyForBot(parent.id), 20)
  assert.ok(parentMessages.some((message) => /continuado/.test(message.text)), 'mensagem de continuação deve aparecer no chat pai')
  assert.ok(durable.listEvents({ jobId: sent.jobId, limit: 100 }).some((event) => event.type === 'job.continuation_completed'))
  await durable.close()
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
})

test('T32 aprovação delegada por thread autoriza somente o mesmo tool/risk naquela thread', async () => {
  const { root, store, durable } = await setup()
  const bot = await addBot(store, { name: 'Delegation' })
  const queue = new ConfirmationQueue({ store, durable, emit() {}, logger: { warn() {} }, timeoutMs: 5000 })
  const first = queue.request({
    bot, tool: 'bash', args: { command: 'sudo id' }, reason: 'system_config',
    turnId: 'turn-parent', threadId: 'thread-1', parentTurnId: null
  })
  await new Promise((resolve) => setTimeout(resolve, 30))
  const approval = durable.listApprovals({ limit: 1 })[0]
  assert.equal(approval.threadId, 'thread-1')
  queue.resolve(approval.id, true, '', { scope: 'thread' })
  assert.equal(await first, true)
  assert.equal(durable.getApproval(approval.id).delegatedScope, 'thread')
  assert.equal(durable.listApprovalGrants({ threadId: 'thread-1' }).length, 1)

  const delegated = await queue.request({
    bot, tool: 'bash', args: { command: 'sudo id' }, reason: 'system_config',
    turnId: 'turn-child', threadId: 'thread-1', parentTurnId: 'turn-parent'
  })
  assert.equal(delegated, true)
  assert.equal(durable.listApprovals({ limit: 10 }).length, 1, 'grant não deve criar nova aprovação')
  const other = queue.request({
    bot, tool: 'bash', args: { command: 'sudo id' }, reason: 'system_config',
    turnId: 'turn-other', threadId: 'thread-2'
  })
  await new Promise((resolve) => setTimeout(resolve, 30))
  assert.equal(durable.listApprovals({ status: 'pending', limit: 10 }).length, 1, 'outra thread ainda pede aprovação')
  const pending = durable.listApprovals({ status: 'pending', limit: 1 })[0]
  queue.resolve(pending.id, false)
  assert.equal(await other, false)
  await durable.close()
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
})
