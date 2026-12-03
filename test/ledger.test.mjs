import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { BotsApi } from '../src/api.js'
import { makeHarness } from './harness.mjs'

async function waitFor(check, message) {
  for (let i = 0; i < 200; i += 1) {
    const value = await check()
    if (value) return value
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error(message)
}

test('T39 ledger registra projeto, tarefas e dependência entre jobs', async () => {
  const h = await makeHarness()
  const parent = await h.addBot('Coordenador')
  const worker = await h.addBot('Executor')
  h.responses.push({ text: 'primeira entrega', toolCalls: [] })
  const first = await h.runner.sendInterbot(parent, worker, 'primeira tarefa', { wait: false, autoContinue: false, threadId: 'thread-ledger' })
  const firstJob = await waitFor(() => {
    const job = h.durable.getJob(first.jobId)
    return job?.status === 'completed' ? job : null
  }, 'primeiro job não concluiu')
  const syntheticTurn = h.durable.createTurn({
    botId: parent.id,
    jobId: firstJob.id,
    threadId: 'thread-ledger',
    prompt: 'continuação',
    chatKey: 'd:ledger'
  })
  h.responses.push({ text: 'segunda entrega', toolCalls: [] })
  const second = await h.runner.sendInterbot(parent, worker, 'segunda tarefa', {
    wait: false,
    autoContinue: false,
    parentTurnId: syntheticTurn.id
  })
  await waitFor(() => h.durable.getJob(second.jobId)?.status === 'completed', 'segundo job não concluiu')
  const ledger = h.runner.runtimeDb.ledger()
  const project = ledger.find((item) => item.id === 'thread-ledger')
  assert.ok(project)
  assert.equal(project.summary.total, 2)
  assert.equal(project.summary.completed, 2)
  const task = project.tasks.find((item) => item.id === second.jobId)
  assert.deepEqual(task.dependsOn, [firstJob.id])
  assert.equal(task.status, 'completed')
  await h.cleanup()
})

test('T40 métricas e relatório de auditoria agregam runtime, filas e riscos', async () => {
  const h = await makeHarness()
  const bot = await h.addBot('Métrica')
  h.store.addAudit({ kind: 'tool', botId: bot.id, tool: 'bash', risk: 'system_config', result: 'teste' })
  h.runner.runtimeDb.upsertProject({ id: 'p1', name: 'Projeto 1' })
  h.runner.runtimeDb.upsertTask({ id: 't1', projectId: 'p1', title: 'Tarefa 1', status: 'completed', ownerBotId: bot.id })
  h.runner.runtimeDb.appendEvent({ type: 'teste', stream: true, payload: { type: 'teste' } })
  const api = new BotsApi({ ctx: h.ctx, store: h.store, runner: h.runner, groups: null, desktop: null, confirmations: null, durable: h.durable, config: {}, logger: null })
  const metrics = api.metricsSnapshot()
  assert.equal(metrics.projects.total, 1)
  assert.equal(metrics.projects.completed, 1)
  assert.equal(metrics.counts.events.stream, 1)
  assert.equal(metrics.counts.tasks.completed, 1)
  assert.ok(metrics.uptimeSeconds >= 0)
  const report = api.auditReport()
  assert.equal(report.tasks.total, 1)
  assert.equal(report.tasks.completed, 1)
  assert.equal(report.byRisk.system_config, 1)
  assert.equal(report.auditEntries, 1)

  const chunks = []
  const res = { writeHead() {}, end(value) { chunks.push(String(value)) } }
  api.handleMetrics(res, new URL('http://x/bots-api/metrics?format=prometheus'))
  assert.match(chunks.join(''), /dsh_bots_turns_started/)
  assert.match(chunks.join(''), /dsh_bots_tasks\{status="completed"\} 1/)
  await h.cleanup()
})
