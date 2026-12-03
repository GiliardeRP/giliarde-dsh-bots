import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { RuntimeDb } from '../src/runtime-db.js'
import { TaskBudgetManager } from '../src/task-budget.js'

async function setup(taskBudget = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-budget-'))
  const db = new RuntimeDb(root)
  const manager = new TaskBudgetManager({ runtimeDb: db, config: { taskBudget } })
  return { root, db, manager, cleanup: async () => { db.close(); await fs.rm(root, { recursive: true, force: true }) } }
}

test('T41 orçamento é estimado e associado ao nó raiz', async () => {
  const h = await setup()
  const root = h.manager.ensureRoot({ taskId: 'task-root', botId: 'b1', objective: 'pesquise e produza um dossiê' })
  assert.equal(root.taskId, 'task-root')
  assert.equal(root.rootTaskId, 'task-root')
  assert.ok(root.budget.tokens > 0)
  assert.equal(root.status, 'queued')
  assert.equal(h.manager.get('task-root').role, 'worker')
  await h.cleanup()
})

test('T42 orçamento é compartilhado pela árvore e não multiplica pelo número de filhos', async () => {
  const h = await setup({ defaultTokens: 1000, defaultModelCalls: 4, defaultToolCalls: 4, absoluteTokens: 1000 })
  h.manager.ensureRoot({ taskId: 'task-root', botId: 'root', objective: 'coordene' })
  h.manager.ensureChild({ taskId: 'child-a', parentTaskId: 'task-root', botId: 'a', objective: 'a' })
  h.manager.ensureChild({ taskId: 'child-b', parentTaskId: 'task-root', botId: 'b', objective: 'b' })
  assert.equal(h.manager.consume('child-a', { tokens: 600 }).allowed, true)
  const second = h.manager.consume('child-b', { tokens: 600 })
  assert.equal(second.allowed, false, 'o consumo combinado não pode passar do orçamento raiz')
  assert.equal(h.manager.get('task-root').usage.tokens, 600)
  assert.equal(h.manager.get('child-a').usage.tokens, 600)
  assert.equal(h.manager.get('child-b').usage.tokens, 0)
  await h.cleanup()
})

test('T43 extensão controlada amplia o orçamento quando há progresso', async () => {
  const h = await setup({ defaultTokens: 1000, defaultModelCalls: 4, autoExtendAt: 0.5, extensionFactor: 2, maxExtensions: 2 })
  h.manager.ensureRoot({ taskId: 'task-root', botId: 'b', objective: 'x' })
  h.manager.consume('task-root', { tokens: 900 })
  h.manager.observeTool('task-root', { signature: 'write', resultHash: 'h1', artifact: true })
  const extended = h.manager.maybeExtend('task-root', { progress: true })
  assert.ok(extended)
  assert.ok(extended.budget.tokens > 1000)
  assert.equal(extended.budget.extensions, 1)
  await h.cleanup()
})

test('T44 limite financeiro não é ampliado sem autorização', async () => {
  const h = await setup({ defaultTokens: 10000, defaultCostUsd: 0.01, autoExtendAt: 0.5, autoExtendCost: false })
  h.manager.ensureRoot({ taskId: 'task-root', botId: 'b', objective: 'x' })
  h.manager.consume('task-root', { costUsd: 0.01 }, { allowOver: true })
  h.manager.observeTool('task-root', { signature: 'bash', resultHash: 'h', artifact: false })
  assert.equal(h.manager.maybeExtend('task-root', { progress: true }), null)
  const granted = h.manager.grant('task-root', { costUsd: 0.05 })
  assert.equal(granted.budget.costUsd, 0.05)
  await h.cleanup()
})

test('T45 estagnação é detectada por assinatura repetida, não por texto', async () => {
  const h = await setup()
  h.manager.ensureRoot({ taskId: 'task-root', botId: 'b', objective: 'x' })
  let result
  for (let i = 0; i < 4; i += 1) {
    result = h.manager.observeTool('task-root', { signature: 'bash:abc', resultHash: 'same', isError: false })
  }
  assert.equal(result.stagnant, true)
  assert.match(result.reason, /repetição/)
  await h.cleanup()
})

test('T46 cancelamento propaga para toda a subárvore', async () => {
  const h = await setup()
  h.manager.ensureRoot({ taskId: 'task-root', botId: 'root', objective: 'x' })
  h.manager.ensureChild({ taskId: 'child-a', parentTaskId: 'task-root', botId: 'a', objective: 'a' })
  h.manager.ensureChild({ taskId: 'grandchild', parentTaskId: 'child-a', botId: 'b', objective: 'b' })
  assert.equal(h.manager.cancelTree('child-a', 'teste'), 2)
  assert.equal(h.manager.get('child-a').status, 'cancelled')
  assert.equal(h.manager.get('grandchild').status, 'cancelled')
  assert.equal(h.manager.get('task-root').status, 'queued')
  await h.cleanup()
})

test('T61 orçamento e hierarquia sobrevivem ao reload do SQLite', async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-budget-reload-'))
  const first = new RuntimeDb(rootDir)
  const manager = new TaskBudgetManager({ runtimeDb: first, config: { taskBudget: {} } })
  manager.ensureRoot({ taskId: 'task-root', botId: 'root', objective: 'x' })
  manager.ensureChild({ taskId: 'child', parentTaskId: 'task-root', botId: 'child', objective: 'y' })
  manager.consume('child', { tokens: 123 })
  first.close()
  const second = new RuntimeDb(rootDir)
  const reloaded = new TaskBudgetManager({ runtimeDb: second, config: { taskBudget: {} } })
  assert.equal(reloaded.get('child').usage.tokens, 123)
  assert.equal(reloaded.get('task-root').usage.tokens, 123)
  assert.equal(reloaded.get('task-root').role, 'coordinator')
  second.close()
  await fs.rm(rootDir, { recursive: true, force: true })
})
