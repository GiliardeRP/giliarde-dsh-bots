import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import { RuntimeDb } from '../src/runtime-db.js'
import { BotsApi } from '../src/api.js'
import { makeHarness } from './harness.mjs'

function fakeRes() {
  return {
    chunks: [],
    writeHead() {},
    write(chunk) { this.chunks.push(String(chunk)); return true },
    end() {}
  }
}

function frames(text) {
  return String(text).split('\n\n').map((block) => {
    if (!block.trim() || block.startsWith(':') || block.startsWith('retry:')) return null
    const id = /^id: (\d+)$/m.exec(block)
    const data = /^data: (.+)$/m.exec(block)
    return data ? { id: id ? Number(id[1]) : null, data: JSON.parse(data[1]) } : null
  }).filter(Boolean)
}

test('T33 log de eventos persiste, pagina e filtra por turno/job', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-evt-'))
  const db = new RuntimeDb(root)
  const a = db.appendEvent({ type: 'turn.started', turnId: 't1', stream: true, payload: { type: 'turn.started', at: 1 } })
  const b = db.appendEvent({ type: 'tool.result', turnId: 't1', jobId: 'j1', stream: false, payload: { type: 'tool.result', at: 2 } })
  const c = db.appendEvent({ type: 'message', stream: true, payload: { type: 'message', at: 3 } })
  assert.ok(b.seq > a.seq && c.seq > b.seq)
  assert.equal(db.listEvents({ after: a.seq }).length, 2)
  assert.equal(db.listEvents({ turnId: 't1' }).length, 2)
  assert.equal(db.listEvents({ jobId: 'j1' }).length, 1)
  assert.equal(db.listEvents({ stream: true }).length, 2)
  assert.equal(db.listEvents({ after: 0, limit: 1, order: 'desc' })[0].type, 'message')
  db.close()
  const reopened = new RuntimeDb(root)
  assert.equal(reopened.listEvents().length, 3)
  assert.equal(reopened.lastEventSeq(), c.seq)
  reopened.close()
  await fs.rm(root, { recursive: true, force: true })
})

test('T34 SSE emite id, guarda evento e recupera por Last-Event-ID sem duplicar', async () => {
  const h = await makeHarness()
  const api = new BotsApi({ ctx: h.ctx, store: h.store, runner: h.runner, groups: null, desktop: null, confirmations: null, durable: h.durable, config: {}, logger: null })
  const req1 = new EventEmitter(); req1.url = '/bots-api/events'; req1.headers = {}
  const res1 = fakeRes()
  api.handleEvents(req1, res1)
  api.broadcastEvent({ type: 'message', at: 1000, message: { id: 'm1', text: 'um' } })
  api.broadcastEvent({ type: 'message', at: 1001, message: { id: 'm2', text: 'dois' } })
  const firstFrames = frames(res1.chunks.join(''))
  const messages = firstFrames.filter((frame) => frame.data.type === 'message')
  assert.equal(messages.length, 2)
  assert.ok(messages[0].id && messages[1].id > messages[0].id)
  assert.equal(messages[0].data.seq, messages[0].id)
  req1.emit('close')

  const req2 = new EventEmitter(); req2.url = '/bots-api/events'; req2.headers = { 'last-event-id': String(messages[0].id) }
  const res2 = fakeRes()
  api.handleEvents(req2, res2)
  const replay = frames(res2.chunks.join(''))
  assert.equal(replay.filter((frame) => frame.data.type === 'message').length, 1, 'só o evento após o último id deve ser reenviado')
  assert.equal(replay.find((frame) => frame.data.type === 'message').data.message.id, 'm2')
  const hello = replay.find((frame) => frame.data.type === 'hello')
  assert.equal(hello.data.replayed, 1)
  req2.emit('close')
  await h.cleanup()
})
