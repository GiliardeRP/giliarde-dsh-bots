import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { chatKeyForBot } from '../src/store.js'
import { makeHarness } from './harness.mjs'

async function waitFor(check, message) {
  for (let i = 0; i < 200; i += 1) {
    const value = await check()
    if (value) return value
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error(message)
}

test('T27 contexto da thread preserva passos anteriores e entra no próximo prompt', async () => {
  const h = await makeHarness()
  const bot = await h.addBot('Contexto')
  const chatKey = chatKeyForBot(bot.id)
  h.responses.push({ text: 'resultado A', toolCalls: [] })
  const first = await h.runner.runTurn(bot, { prompt: 'primeira etapa', chatKey })
  h.responses.push({ text: 'segunda resposta', toolCalls: [] })
  await h.runner.runTurn(bot, { prompt: 'segunda etapa', chatKey })
  const context = h.runner.runtimeDb.getContext('thread', chatKey)
  assert.equal(context.threadId, chatKey)
  assert.equal(context.lastTurnId, h.durable.listTurns({ botId: bot.id, limit: 1 })[0].id)
  assert.ok(context.turns.some((turn) => turn.turnId === first.turnId && turn.text === 'resultado A'))
  assert.match(h.calls[1].system, /CONTEXTO DA TAREFA\/THREAD/)
  assert.match(h.calls[1].system, /resultado A/)
  await h.cleanup()
})

test('T28 memória global, de thread e de tarefa não vazam entre escopos', async () => {
  const h = await makeHarness()
  const bot = await h.addBot('Memória')
  h.store.addMemory(bot.id, 'fato global', 'manual')
  h.store.addMemory(bot.id, 'segredo da thread A', 'manual', { scope: 'thread', threadId: 'thread-A' })
  h.store.addMemory(bot.id, 'segredo da thread B', 'manual', { scope: 'thread', threadId: 'thread-B' })
  h.store.addMemory(bot.id, 'detalhe da tarefa J', 'manual', { scope: 'task', taskId: 'job-J' })
  const promptA = h.runner.systemPrompt(bot, 'direct', null, { threadId: 'thread-A', jobId: null })
  assert.match(promptA, /fato global/)
  assert.match(promptA, /segredo da thread A/)
  assert.doesNotMatch(promptA, /segredo da thread B/)
  assert.doesNotMatch(promptA, /detalhe da tarefa J/)
  const promptJob = h.runner.systemPrompt(bot, 'interbot', null, { threadId: 'thread-A', jobId: 'job-J' })
  assert.match(promptJob, /detalhe da tarefa J/)
  await h.cleanup()
})

test('T29 job herda a thread do pai e registra artefato e contexto da tarefa', async () => {
  const h = await makeHarness()
  const parent = await h.addBot('Pai')
  const worker = await h.addBot('Filho')
  const chatKey = chatKeyForBot(parent.id)
  h.responses.push({ text: 'pedido preparado', toolCalls: [] })
  const parentRun = await h.runner.runTurn(parent, { prompt: 'prepare', chatKey })
  await fs.mkdir(h.store.sharedWorkspace(), { recursive: true })
  await fs.writeFile(`${h.store.sharedWorkspace()}/entrega.md`, 'conteúdo')
  h.responses.push({ text: '', toolCalls: [] })
  const sent = await h.runner.sendInterbot(parent, worker, 'entregue', {
    wait: false,
    autoContinue: false,
    parentTurnId: parentRun.turnId,
    expects: ['entrega.md']
  })
  const job = await waitFor(() => {
    const current = h.durable.getJob(sent.jobId)
    return current?.status === 'completed' ? current : null
  }, 'job não concluiu')
  const workerTurn = h.durable.getTurn(job.turnId)
  assert.equal(workerTurn.threadId, parentRun.turnId ? h.durable.getTurn(parentRun.turnId).threadId : chatKey)
  assert.equal(workerTurn.threadId, chatKey)
  const artifacts = h.runner.runtimeDb.listArtifacts({ jobId: sent.jobId })
  assert.equal(artifacts.length, 1)
  assert.equal(artifacts[0].path, 'entrega.md')
  assert.equal(artifacts[0].kind, 'file')
  const task = h.runner.runtimeDb.getContext('task', sent.jobId)
  assert.equal(task.status, 'completed')
  assert.equal(task.threadId, chatKey)
  assert.equal(task.artifacts[0].path, 'entrega.md')
  await h.cleanup()
})
