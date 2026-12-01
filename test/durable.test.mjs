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
  await fs.rm(root, { recursive: true, force: true })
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
  await fs.rm(root, { recursive: true, force: true })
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
  await fs.rm(root, { recursive: true, force: true })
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
  await fs.rm(root, { recursive: true, force: true })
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
  await fs.rm(root, { recursive: true, force: true })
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
  await fs.rm(root, { recursive: true, force: true })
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
  await fs.rm(root, { recursive: true, force: true })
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
  await fs.rm(root, { recursive: true, force: true })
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
  await fs.rm(root, { recursive: true, force: true })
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
  await fs.rm(root, { recursive: true, force: true })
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
  await fs.rm(root, { recursive: true, force: true })
})
