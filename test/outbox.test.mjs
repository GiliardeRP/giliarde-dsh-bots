import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Outbox } from '../src/outbox.js'

test('outbox persiste evento e confirma entrega após reload', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-outbox-'))
  const a = await new Outbox(root).load()
  const { event } = await a.enqueue({ type: 'job.completed', botId: 'b', payload: { id: 'j' }, dedupeKey: 'j' })
  assert.equal((await a.enqueue({ type: 'job.completed', botId: 'b', payload: { id: 'j' }, dedupeKey: 'j' })).duplicated, true)
  const b = await new Outbox(root).load()
  assert.equal(b.pending().length, 1)
  await b.delivered(event.id)
  assert.equal((await new Outbox(root).load()).pending().length, 0)
  await fs.rm(root, { recursive: true, force: true })
})
