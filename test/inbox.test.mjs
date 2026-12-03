import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { InboxStore } from '../src/inbox.js'

test('inbox persiste, deduplica e confirma entrega', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-inbox-'))
  const a = await new InboxStore(root).load()
  const first = await a.enqueue({ botId: 'b', payload: { x: 1 }, dedupeKey: 'k' })
  const second = await a.enqueue({ botId: 'b', payload: { x: 1 }, dedupeKey: 'k' })
  assert.equal(first.duplicated, false); assert.equal(second.duplicated, true)
  assert.equal(a.pending('b').length, 1)
  await a.ack(first.entry.id)
  const b = await new InboxStore(root).load()
  assert.equal(b.pending('b').length, 0)
  await fs.rm(root, { recursive: true, force: true })
})

test('inbox mantém eventos pendentes após falha de leitura', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-inbox-'))
  const a = await new InboxStore(root).load()
  await a.enqueue({ botId: 'b', payload: { job: '1' } })
  const b = await new InboxStore(root).load()
  assert.equal(b.pending('b')[0].payload.job, '1')
  await fs.rm(root, { recursive: true, force: true })
})

test('inbox agenda retry com backoff e respeita due', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-inbox-'))
  const a = await new InboxStore(root).load()
  const { entry } = await a.enqueue({ botId: 'b' })
  await a.fail(entry.id, { error: 'rede', delayMs: 5000 })
  assert.equal(a.pending('b').length, 1)
  assert.equal(a.due('b').length, 0)
  assert.equal(a.pending('b')[0].attempts, 1)
  await fs.rm(root, { recursive: true, force: true })
})
