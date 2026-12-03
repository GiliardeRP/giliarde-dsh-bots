import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { makeHarness } from './harness.mjs'
import { BotsApi } from '../src/api.js'

async function waitFor(check, message, attempts = 300) {
  for (let i = 0; i < attempts; i += 1) {
    const value = await check()
    if (value) return value
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error(message)
}

function budget(overrides = {}) {
  return { taskBudget: { defaultModelCalls: 100, defaultToolCalls: 100, defaultTokens: 500000, ...overrides } }
}

test('T47 agente simples conclui e fecha o orçamento da tarefa', async () => {
  const h = await makeHarness({ config: budget() })
  const bot = await h.addBot('Simples')
  h.responses.push({ text: 'resultado', toolCalls: [] })
  const result = await h.runner.runTurn(bot, { prompt: 'faça', chatKey: `d:${bot.id}` })
  const turn = h.durable.getTurn(result.turnId)
  const task = h.runner.taskBudget.get(turn.taskId)
  assert.equal(turn.status, 'completed')
  assert.equal(task.status, 'completed')
  assert.equal(task.usage.modelCalls, 1)
  assert.equal(task.role, 'worker')
  await h.cleanup()
})

test('T48 tarefa com muitas operações baratas não para por contagem de passos', async () => {
  const h = await makeHarness({ config: budget({ defaultModelCalls: 60, defaultToolCalls: 60 }) })
  const bot = await h.addBot('Baratas')
  for (let i = 0; i < 30; i += 1) {
    h.responses.push({ text: '', toolCalls: [{ id: `b${i}`, name: 'bash', arguments: { command: `echo ${i}` } }] })
  }
  h.responses.push({ text: 'fim', toolCalls: [] })
  const result = await h.runner.runTurn(bot, { prompt: 'muitas operações', chatKey: `d:${bot.id}` })
  assert.equal(result.text, 'fim')
  assert.equal(h.durable.getTurn(result.turnId).step, 30)
  await h.cleanup()
})

test('T49 tarefa com poucas chamadas caras pausa em partial ao esgotar modelo', async () => {
  const h = await makeHarness({ config: budget({ defaultModelCalls: 1, maxExtensions: 0 }) })
  const bot = await h.addBot('Cara')
  h.responses.push({ text: '', toolCalls: [{ id: 'c1', name: 'bash', arguments: { command: 'echo a' } }] })
  const result = await h.runner.runTurn(bot, { prompt: 'caro', chatKey: `d:${bot.id}` })
  const turn = h.durable.getTurn(result.turnId)
  assert.equal(result.partial, true)
  assert.equal(turn.status, 'partial')
  assert.equal(h.runner.taskBudget.get(turn.taskId).status, 'partial')
  await h.cleanup()
})

test('T50 orçamento global é compartilhado por gestor e subordinado', async () => {
  const h = await makeHarness({ config: budget({ defaultModelCalls: 20, defaultToolCalls: 20 }) })
  const parent = await h.addBot('Coordenador')
  const child = await h.addBot('Subordinado')
  h.responses.push({ text: 'base', toolCalls: [] })
  const parentTurn = await h.runner.runTurn(parent, { prompt: 'coordene', chatKey: `d:${parent.id}` })
  h.responses.push({ text: 'entrega', toolCalls: [] })
  await h.runner.sendInterbot(parent, child, 'faça a parte', { wait: true, parentTurnId: parentTurn.turnId, autoContinue: false })
  const root = h.runner.taskBudget.get(h.durable.getTurn(parentTurn.turnId).taskId)
  assert.ok(root.usage.modelCalls >= 2, 'o consumo do subordinado deve entrar no orçamento raiz')
  assert.ok(root.data.agents.includes(child.id))
  await h.cleanup()
})

test('T51 agente cria dois subordinados dinamicamente na mesma tarefa', async () => {
  const h = await makeHarness({ config: budget() })
  const manager = await h.addBot('Dinâmico')
  h.responses.push({
    text: '',
    toolCalls: [
      { id: 'a', name: 'create_bot', arguments: { name: 'ALFA', description: 'sub' } },
      { id: 'b', name: 'create_bot', arguments: { name: 'BETA', description: 'sub' } }
    ]
  })
  h.responses.push({ text: 'dois criados', toolCalls: [] })
  const result = await h.runner.runTurn(manager, { prompt: 'crie dois subordinados', chatKey: `d:${manager.id}` })
  const task = h.runner.taskBudget.get(h.durable.getTurn(result.turnId).taskId)
  assert.equal(h.store.listBots().length, 3)
  assert.equal(task.role, 'coordinator')
  assert.equal(task.data.agents.length, 3)
  await h.cleanup()
})

test('T52 subordinado cria outro nível de agente dentro da mesma árvore', async () => {
  const h = await makeHarness({ config: budget() })
  const parent = await h.addBot('Nível1')
  const child = await h.addBot('Nível2')
  h.responses.push({ text: 'base', toolCalls: [] })
  const parentTurn = await h.runner.runTurn(parent, { prompt: 'coordene', chatKey: `d:${parent.id}` })
  h.responses.push({ text: '', toolCalls: [{ id: 'n', name: 'create_bot', arguments: { name: 'Nível3', description: 'neto' } }] })
  h.responses.push({ text: 'neto criado', toolCalls: [] })
  await h.runner.sendInterbot(parent, child, 'crie um neto', { wait: true, parentTurnId: parentTurn.turnId, autoContinue: false })
  const root = h.runner.taskBudget.get(h.durable.getTurn(parentTurn.turnId).taskId)
  assert.equal(h.store.listBots().length, 3)
  assert.equal(root.data.agents.length, 3)
  assert.ok(h.runner.taskBudget.tree(root.taskId).some((item) => item.parentTaskId))
  await h.cleanup()
})

test('T53 orçamento pode ser ampliado e turno partial retomado', async () => {
  const h = await makeHarness({ config: budget({ defaultModelCalls: 1, maxExtensions: 0 }) })
  const bot = await h.addBot('Retomada')
  h.responses.push({ text: '', toolCalls: [{ id: 'c1', name: 'bash', arguments: { command: 'echo a' } }] })
  const first = await h.runner.runTurn(bot, { prompt: 'continue', chatKey: `d:${bot.id}` })
  const turn = h.durable.getTurn(first.turnId)
  assert.equal(turn.status, 'partial')
  h.runner.taskBudget.grant(turn.taskId, { modelCalls: 10, toolCalls: 10 })
  h.responses.push({ text: 'agora sim', toolCalls: [] })
  const resumed = await h.runner.resumeTurn(turn.id)
  assert.equal(resumed.text, 'agora sim')
  assert.equal(h.durable.getTurn(turn.id).status, 'completed')
  await h.cleanup()
})

test('T54 job PENDENTE sem artefato fica partial e não conclui a tarefa', async () => {
  const h = await makeHarness({ config: budget() })
  const parent = await h.addBot('Pai')
  const child = await h.addBot('Filho')
  h.responses.push({ text: 'PENDENTE: falta o arquivo', toolCalls: [] })
  const sent = await h.runner.sendInterbot(parent, child, 'produza o dossiê', { wait: false, autoContinue: false, expects: ['dossie.md'] })
  const job = await waitFor(() => {
    const current = h.durable.getJob(sent.jobId)
    return ['failed', 'partial', 'completed'].includes(current?.status) ? current : null
  }, 'job não terminou')
  assert.equal(job.status, 'partial')
  assert.equal(h.runner.taskBudget.get(job.taskId).status, 'partial')
  await h.cleanup()
})

test('T55 artefato validado conclui job e tarefa', async () => {
  const h = await makeHarness({ config: budget() })
  const parent = await h.addBot('Pai2')
  const child = await h.addBot('Filho2')
  await fs.mkdir(h.store.sharedWorkspace(), { recursive: true })
  await fs.writeFile(path.join(h.store.sharedWorkspace(), 'dossie.md'), 'conteúdo')
  h.responses.push({ text: 'entregue', toolCalls: [] })
  const sent = await h.runner.sendInterbot(parent, child, 'produza', { wait: false, autoContinue: false, expects: ['dossie.md'] })
  const job = await waitFor(() => {
    const current = h.durable.getJob(sent.jobId)
    return ['failed', 'partial', 'completed'].includes(current?.status) ? current : null
  }, 'job não terminou')
  assert.equal(job.status, 'completed')
  assert.equal(h.runner.taskBudget.get(job.taskId).status, 'completed')
  await h.cleanup()
})

test('T56 repetição improdutiva pausa a execução por evidência estruturada', async () => {
  const h = await makeHarness({ config: budget({ defaultToolCalls: 50, defaultModelCalls: 50 }) })
  const bot = await h.addBot('Repetidor')
  for (let i = 0; i < 4; i += 1) {
    h.responses.push({ text: '', toolCalls: [{ id: `r${i}`, name: 'bash', arguments: { command: 'echo mesmo' } }] })
  }
  const result = await h.runner.runTurn(bot, { prompt: 'repita', chatKey: `d:${bot.id}` })
  const turn = h.durable.getTurn(result.turnId)
  assert.equal(result.partial, true)
  assert.equal(turn.status, 'partial')
  assert.match(turn.error, /estagnação/)
  await h.cleanup()
})

test('T57 cancelamento de tarefa propaga estado aos filhos', async () => {
  const h = await makeHarness({ config: budget() })
  const parent = await h.addBot('CancelPai')
  const child = await h.addBot('CancelFilho')
  h.responses.push({ text: 'base', toolCalls: [] })
  const parentTurn = await h.runner.runTurn(parent, { prompt: 'coordene', chatKey: `d:${parent.id}` })
  const sent = await h.runner.sendInterbot(parent, child, 'demore', { wait: false, autoContinue: false, parentTurnId: parentTurn.turnId })
  h.runner.cancelJob(sent.jobId, 'teste')
  assert.equal(h.runner.taskBudget.get(sent.jobId).status, 'cancelled')
  await h.cleanup()
})

test('T58 limite financeiro pausa em vez de ultrapassar sem autorização', async () => {
  const h = await makeHarness({ config: budget({ defaultCostUsd: 0.001, costPerMillionTokens: 1000, maxExtensions: 0 }) })
  const bot = await h.addBot('Financeiro')
  h.responses.push({ text: 'caro', usage: { inputTokens: 1000, outputTokens: 0, totalTokens: 1000 }, toolCalls: [] })
  const result = await h.runner.runTurn(bot, { prompt: 'caro', chatKey: `d:${bot.id}` })
  const turn = h.durable.getTurn(result.turnId)
  assert.equal(result.partial, true)
  assert.equal(turn.status, 'partial')
  assert.equal(h.runner.taskBudget.get(turn.taskId).status, 'partial')
  await h.cleanup()
})

test('T59 regressão Ford: pesquisa longa não para em 12 e grava dossiê validado', async () => {
  const h = await makeHarness({ config: budget({ defaultModelCalls: 20, defaultToolCalls: 30 }) })
  const parent = await h.addBot('GestorFord')
  const scout = await h.addBot('ScoutFord')
  await fs.mkdir(h.store.sharedWorkspace(), { recursive: true })
  for (let i = 0; i < 6; i += 1) h.responses.push({ text: '', toolCalls: [{ id: `s${i}`, name: 'web_search', arguments: { query: `Fusion fonte ${i}` } }] })
  h.responses.push({ text: '', toolCalls: [{ id: 'w', name: 'write', arguments: { path: 'fusion_dossie.md', content: '# Dossiê Fusion\nFIPE 63.913' } }] })
  h.responses.push({ text: 'dossiê entregue', toolCalls: [] })
  const sent = await h.runner.sendInterbot(parent, scout, 'produza o dossiê', { wait: false, autoContinue: false, expects: ['fusion_dossie.md'] })
  const job = await waitFor(() => {
    const current = h.durable.getJob(sent.jobId)
    return ['completed', 'failed', 'partial'].includes(current?.status) ? current : null
  }, 'job Ford não terminou')
  assert.equal(job.status, 'completed')
  const dossier = await fs.readFile(path.join(h.store.sharedWorkspace(), 'fusion_dossie.md'), 'utf8')
  assert.match(dossier, /FIPE 63\.913/)
  const turn = h.durable.getTurn(job.turnId)
  assert.ok(turn.step >= 7)
  assert.equal(h.runner.taskBudget.get(job.taskId).status, 'completed')
  await h.cleanup()
})


test('T60 API de tarefas permite ampliar orçamento e expõe o estado', async () => {
  const h = await makeHarness({ config: budget() })
  const bot = await h.addBot('API')
  h.responses.push({ text: 'ok', toolCalls: [] })
  const result = await h.runner.runTurn(bot, { prompt: 'api', chatKey: `d:${bot.id}` })
  const taskId = h.durable.getTurn(result.turnId).taskId
  const api = new BotsApi({ ctx: h.ctx, store: h.store, runner: h.runner, groups: null, desktop: null, confirmations: null, durable: h.durable, config: {}, logger: null })
  const chunks = []
  const res = { writeHead() {}, end(value) { chunks.push(String(value)) } }
  await api.handlePost(`/bots-api/runtime/tasks/${encodeURIComponent(taskId)}/budget`, { modelCalls: 50, toolCalls: 100 }, res)
  const payload = JSON.parse(chunks.join(''))
  assert.equal(payload.ok, true)
  assert.ok(payload.task.budget.modelCalls >= 50)
  assert.ok(api.metricsSnapshot().budgets.tasks >= 1)
  await h.cleanup()
})

test('T62 orçamento é ampliado automaticamente diante de progresso real', async () => {
  const h = await makeHarness({ config: budget({ defaultModelCalls: 2, defaultToolCalls: 10, autoExtendAt: 0.5, extensionFactor: 2, maxExtensions: 2 }) })
  const bot = await h.addBot('Adaptativo')
  h.responses.push({ text: '', toolCalls: [{ id: 'a', name: 'bash', arguments: { command: 'echo a' } }] })
  h.responses.push({ text: '', toolCalls: [{ id: 'b', name: 'bash', arguments: { command: 'echo b' } }] })
  h.responses.push({ text: 'concluído', toolCalls: [] })
  const result = await h.runner.runTurn(bot, { prompt: 'trabalhe', chatKey: `d:${bot.id}` })
  const task = h.runner.taskBudget.get(h.durable.getTurn(result.turnId).taskId)
  assert.equal(result.text, 'concluído')
  assert.ok(task.budget.extensions >= 1)
  assert.ok(task.budget.modelCalls > 2)
  await h.cleanup()
})

test('T63 resposta PENDENTE não conclui uma tarefa raiz', async () => {
  const h = await makeHarness({ config: budget() })
  const bot = await h.addBot('Pendente')
  h.responses.push({ text: 'PENDENTE: falta consolidar o arquivo', toolCalls: [] })
  const result = await h.runner.runTurn(bot, { prompt: 'entregue', chatKey: `d:${bot.id}` })
  const turn = h.durable.getTurn(result.turnId)
  assert.equal(result.partial, true)
  assert.equal(turn.status, 'partial')
  assert.equal(h.runner.taskBudget.get(turn.taskId).status, 'partial')
  await h.cleanup()
})
