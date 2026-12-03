import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { makeHarness } from './harness.mjs'

test('harness mede turnos concluídos e fila vazia', async () => {
  const h = await makeHarness()
  const bot = await h.addBot('Metric')
  h.responses.push({ text: 'feito', toolCalls: [] })
  const result = await h.runner.runTurn(bot, { prompt: 'x', chatKey: `d:${bot.id}` })
  assert.equal(result.text, 'feito')
  const metrics = h.runner.metricsSnapshot()
  assert.equal(metrics.turns.started, 1)
  assert.equal(metrics.turns.completed, 1)
  assert.equal(metrics.turns.failed, 0)
  assert.equal(metrics.queues[bot.id] ?? 0, 0)
  await h.cleanup()
})

test('harness conta jobs por estado sem alterar o fluxo', async () => {
  const h = await makeHarness()
  const bot = await h.addBot('Jobs')
  const job = h.durable.createJob({ fromBotId: bot.id, fromName: bot.name, toBotId: bot.id, toName: bot.name, text: 'x' })
  h.durable.updateJob(job.id, { status: 'queued' })
  const metrics = h.runner.metricsSnapshot()
  assert.equal(metrics.jobs.total, 1)
  assert.equal(metrics.jobs.byStatus.queued, 1)
  await h.cleanup()
})

test('registry espelha ciclo do job executado pelo runner', async () => {
  const h = await makeHarness()
  const parent = await h.addBot('Parent')
  const worker = await h.addBot('Worker')
  h.responses.push({ text: 'entrega', toolCalls: [] })
  const result = await h.runner.sendInterbot(parent, worker, 'faça', { wait: false, autoContinue: false })
  assert.ok(result.jobId)
  for (let i = 0; i < 100; i += 1) {
    if (h.durable.getJob(result.jobId)?.status === 'completed') break
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  const registry = await h.runner.ensureJobRegistry()
  assert.equal(registry.get(result.jobId)?.status, 'completed')
  await h.cleanup()
})

test('T3 job vazio não conclui e espelha failed', async () => {
  const h = await makeHarness()
  const parent = await h.addBot('P')
  const worker = await h.addBot('W')
  h.responses.push({ text: '', toolCalls: [] })
  const sent = await h.runner.sendInterbot(parent, worker, 'faça', { wait: false, autoContinue: false })
  for (let i = 0; i < 100; i += 1) {
    if (h.durable.getJob(sent.jobId)?.status === 'failed') break
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  assert.equal(h.durable.getJob(sent.jobId)?.status, 'failed')
  assert.equal((await h.runner.ensureJobRegistry()).get(sent.jobId)?.status, 'failed')
  await h.cleanup()
})

test('T4 job sem texto conclui com artefato válido', async () => {
  const h = await makeHarness()
  const parent = await h.addBot('P2')
  const worker = await h.addBot('W2')
  await fs.mkdir(h.store.sharedWorkspace(), { recursive: true })
  await fs.writeFile(`${h.store.sharedWorkspace()}/saida.md`, 'resultado')
  h.responses.push({ text: '', toolCalls: [] })
  const sent = await h.runner.sendInterbot(parent, worker, 'entregue', { wait: false, autoContinue: false, expects: ['saida.md'] })
  for (let i = 0; i < 100; i += 1) {
    if (h.durable.getJob(sent.jobId)?.status === 'completed') break
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  assert.equal(h.durable.getJob(sent.jobId)?.status, 'completed')
  assert.equal(h.durable.getJob(sent.jobId)?.artifact?.path, 'saida.md')
  await h.cleanup()
})

test('conclusão enfileira evento durável na inbox do solicitante', async () => {
  const h = await makeHarness()
  const parent = await h.addBot('P3'); const worker = await h.addBot('W3')
  h.responses.push({ text: 'ok', toolCalls: [] })
  const sent = await h.runner.sendInterbot(parent, worker, 'x', { wait: false, autoContinue: false })
  for (let i = 0; i < 100; i += 1) { if ((await h.runner.ensureInbox()).pending(parent.id).length) break; await new Promise(r => setTimeout(r, 10)) }
  assert.equal((await h.runner.ensureInbox()).pending(parent.id)[0].payload.jobId, sent.jobId)
  await h.cleanup()
})

test('T17/T23 inbox acorda bot ocioso e confirma entrega', async () => {
  const h = await makeHarness()
  const bot = await h.addBot('Wake')
  const inbox = await h.runner.ensureInbox()
  const { entry } = await inbox.enqueue({ botId: bot.id, kind: 'job.completed', payload: { jobId: 'j1' }, dedupeKey: 'j1:completed' })
  h.responses.push({ text: 'evento recebido', toolCalls: [] })
  assert.equal(await h.runner.dispatchInbox(bot.id), true)
  assert.equal((await h.runner.ensureInbox()).pending(bot.id).length, 0)
  await h.cleanup()
})

test('T19/T20 inbox agrupa eventos e recupera pendências após reload', async () => {
  const h = await makeHarness()
  const bot = await h.addBot('Batch')
  const inbox = await h.runner.ensureInbox()
  await inbox.enqueue({ botId: bot.id, kind: 'job.completed', payload: { jobId: 'a' }, dedupeKey: 'a:completed' })
  await inbox.enqueue({ botId: bot.id, kind: 'job.completed', payload: { jobId: 'b' }, dedupeKey: 'b:completed' })
  const { RuntimeDb } = await import('../src/runtime-db.js'); const reloaded = new RuntimeDb(h.root); reloaded.load()
  assert.equal(reloaded.pending(bot.id).length, 2)
  h.responses.push({ text: 'lote', toolCalls: [] })
  assert.equal(await h.runner.dispatchInbox(bot.id), true)
  assert.equal((await h.runner.ensureInbox()).pending(bot.id).length, 0)
  assert.equal(h.calls.length, 1)
  await h.cleanup()
})
