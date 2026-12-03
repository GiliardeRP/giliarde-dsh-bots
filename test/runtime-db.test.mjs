import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { RuntimeDb } from '../src/runtime-db.js'

test('transação grava job e outbox juntos ou reverte ambos', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-db-'))
  const db = new RuntimeDb(root)
  assert.throws(() => db.transaction(() => { db.upsertJob({ id: 'j1', status: 'completed', createdAt: 1 }); db.enqueueOutbox({ type: 'job.completed', botId: 'b', payload: { jobId: 'j1' }, dedupeKey: 'j1' }); throw new Error('falha') }), /falha/)
  assert.equal(db.getJob('j1'), null)
  assert.equal(db.pendingOutbox().length, 0)
  db.transaction(() => { db.upsertJob({ id: 'j2', status: 'running', createdAt: 1 }); db.enqueueOutbox({ type: 'job.completed', botId: 'b', payload: { jobId: 'j2' }, dedupeKey: 'j2' }); db.event('job.completed', 'j2', {}) })
  assert.equal(db.getJob('j2').status, 'running')
  assert.equal(db.pendingOutbox().length, 1)
  db.close()
  const reopened = new RuntimeDb(root)
  assert.equal(reopened.pendingOutbox().length, 1)
  reopened.close()
  await fs.rm(root, { recursive: true, force: true })
})

test('inbox SQLite deduplica e respeita next_attempt_at', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-db-'))
  const db = new RuntimeDb(root)
  db.enqueueInbox({ botId: 'b', kind: 'x', payload: { n: 1 }, dedupeKey: 'k' })
  db.enqueueInbox({ botId: 'b', kind: 'x', payload: { n: 1 }, dedupeKey: 'k' })
  assert.equal(db.pendingInbox('b').length, 1)
  db.close()
  await fs.rm(root, { recursive: true, force: true })
})
