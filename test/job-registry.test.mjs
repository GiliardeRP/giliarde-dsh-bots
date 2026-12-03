import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { JobRegistry } from '../src/job-registry.js'

test('registry persiste, transiciona e recarrega jobs', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-jobs-'))
  const reg = await new JobRegistry(root).load()
  const { job } = await reg.create({ fromBotId: 'a', toBotId: 'b', text: 'x', projectId: 'p' })
  await reg.transition(job.id, 'delivered')
  await reg.transition(job.id, 'running')
  await reg.transition(job.id, 'completed', { result: 'ok' })
  const again = await new JobRegistry(root).load()
  assert.equal(again.get(job.id).status, 'completed')
  assert.equal(again.get(job.id).result, 'ok')
  await fs.rm(root, { recursive: true, force: true })
})

test('registry rejeita transição inválida e deduplica idempotencyKey', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-jobs-'))
  const reg = await new JobRegistry(root).load()
  const first = await reg.create({ text: 'x', idempotencyKey: 'k' })
  const second = await reg.create({ text: 'x', idempotencyKey: 'k' })
  assert.equal(second.duplicated, true)
  assert.equal(second.job.id, first.job.id)
  await assert.rejects(() => reg.transition(first.job.id, 'completed'), /transição proibida/)
  await fs.rm(root, { recursive: true, force: true })
})

test('resolução canônica por id, slug, nome normalizado e erro', () => {
  const agents = [{ id: 'bot-1', name: 'VOX — VOZ, NARRAÇÃO E SINCRONIZAÇÃO' }, { id: 'bot-2', name: 'RADAR — PESQUISA' }]
  assert.equal(JobRegistry.resolveAgent('bot-1', agents).agent.id, 'bot-1')
  assert.equal(JobRegistry.resolveAgent('Vox — voz e narração', agents).agent.id, 'bot-1')
  assert.equal(JobRegistry.resolveAgent('vox', agents).agent.id, 'bot-1')
  assert.equal(JobRegistry.resolveAgent('xyz', agents).error, 'destino não encontrado')
})

test('resolver cobre 6 variações e ambiguidade não escolhe arbitrário', () => {
  const agents = [{ id: 'bot-1', name: 'VOX — VOZ, NARRAÇÃO E SINCRONIZAÇÃO' }, { id: 'bot-2', name: 'RADAR — PESQUISA E ROTEIRO' }, { id: 'bot-3', name: 'VOX — VOZ ALTERNATIVO' }]
  assert.equal(JobRegistry.resolveAgent('bot-1', agents).agent?.id, 'bot-1')
  assert.equal(JobRegistry.resolveAgent('VOX — VOZ, NARRAÇÃO E SINCRONIZAÇÃO', agents).agent?.id, 'bot-1')
  assert.equal(JobRegistry.resolveAgent('vox voz narracao e sincronizacao', agents).agent?.id, 'bot-1')
  assert.equal(JobRegistry.resolveAgent('radar', agents).agent?.id, 'bot-2')
  assert.equal(JobRegistry.resolveAgent('xyz', agents).error, 'destino não encontrado')
  const ambiguous = JobRegistry.resolveAgent('vox', agents)
  assert.ok(ambiguous.candidatos?.length >= 2)
})

test('migra jobs legados sem perder estado nem duplicar', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-jobs-'))
  const reg = await new JobRegistry(root).load()
  const count = await reg.importLegacy([{ id: 'legacy-1', fromBotId: 'a', toBotId: 'b', text: 'x', status: 'completed', result: 'ok', createdAt: 1 }])
  assert.equal(count, 1)
  assert.equal((await reg.importLegacy([{ id: 'legacy-1', status: 'failed' }])), 0)
  assert.equal(reg.get('legacy-1').status, 'completed')
  assert.equal((await new JobRegistry(root).load()).get('legacy-1').result, 'ok')
  await fs.rm(root, { recursive: true, force: true })
})
