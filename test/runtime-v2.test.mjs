import test from 'node:test'
import assert from 'node:assert/strict'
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
