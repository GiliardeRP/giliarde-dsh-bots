import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { RuntimeDb } from '../src/runtime-db.js'

test('mailbox ordena por sequência e claim é atômico', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-mb-'))
  const db = new RuntimeDb(root)
  const a = db.enqueueMailbox({ botId: 'b', payload: { n: 1 } })
  const b = db.enqueueMailbox({ botId: 'b', payload: { n: 2 } })
  assert.ok(b.seq > a.seq)
  const claimed = db.claimMailbox('b', 1)
  assert.equal(claimed.length, 1)
  assert.equal(claimed[0].payload.n, 1)
  assert.equal(db.pendingMailbox('b').length, 1)
  db.close()
  await fs.rm(root, { recursive: true, force: true })
})

test('T21 claims concorrentes não entregam a mesma mensagem duas vezes', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-mb-'))
  const db = new RuntimeDb(root)
  db.enqueueMailbox({ botId: 'b', payload: { n: 1 } })
  const [a, b] = await Promise.all([Promise.resolve(db.claimMailbox('b', 1)), Promise.resolve(db.claimMailbox('b', 1))])
  assert.equal(a.length + b.length, 1)
  db.close()
  await fs.rm(root, { recursive: true, force: true })
})

test('T22 mailbox persiste ciclo de vida, falha e cancelamento', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-mb-'))
  const db = new RuntimeDb(root)
  const row = db.enqueueMailbox({ botId: 'b', kind: 'turn', refId: 'turn-1', payload: { n: 1 } })
  const [claimed] = db.claimMailbox('b', 1, 'turn')
  assert.equal(claimed.id, row.id)
  db.failMailbox(row.id, 'falha transitória', 0)
  const retry = db.getMailbox(row.id)
  assert.equal(retry.status, 'pending')
  assert.equal(retry.attempts, 1)
  db.claimMailbox('b', 1, 'turn')
  db.completeMailbox(row.id)
  assert.equal(db.getMailbox(row.id).status, 'completed')

  const second = db.enqueueMailbox({ botId: 'b', kind: 'turn', refId: 'turn-2', payload: { n: 2 } })
  db.claimMailbox('b', 1, 'turn')
  db.cancelMailbox('turn-2', 'cancelado')
  assert.equal(db.getMailbox(second.id).status, 'cancelled')

  const third = db.enqueueMailbox({ botId: 'b', kind: 'turn', refId: 'turn-3', payload: { n: 3 } })
  db.claimMailbox('b', 1, 'turn')
  db.resetRunningMailbox()
  assert.equal(db.getMailbox(third.id).status, 'pending')
  db.close()
  await fs.rm(root, { recursive: true, force: true })
})
