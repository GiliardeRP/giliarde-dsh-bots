import test from 'node:test'
import assert from 'node:assert/strict'
import { chatKeyForBot } from '../src/store.js'
import { makeHarness } from './harness.mjs'

function deadline(ms, message) {
  return new Promise((_, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms)
    timer.unref?.()
  })
}

test('T24 scheduler executa dois turnos do mesmo bot em paralelo quando configurado', async () => {
  const h = await makeHarness({ config: { maxConcurrentTurnsPerBot: 2 } })
  const bot = await h.addBot('Paralelo')
  let started = 0
  let bothStarted
  const bothStartedPromise = new Promise((resolve) => { bothStarted = resolve })
  let release
  const gate = new Promise((resolve) => { release = resolve })
  h.ctx.llm.stream = async function* stream(options) {
    started += 1
    if (started === 2) bothStarted()
    await gate
    const prompt = String(options.messages?.[0]?.content?.[0]?.text ?? '')
    yield { type: 'block-end', block: { type: 'text', text: `ok:${prompt}` } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
  const first = h.runner.runTurn(bot, { prompt: 'um', chatKey: chatKeyForBot(bot.id) })
  const second = h.runner.runTurn(bot, { prompt: 'dois', chatKey: chatKeyForBot(bot.id) })
  await Promise.race([bothStartedPromise, deadline(2000, 'os dois turnos não iniciaram em paralelo')])
  assert.equal(started, 2)
  assert.equal(h.runner.activeCount(bot.id), 2)
  assert.equal(h.runner.runtimeDb.listMailbox({ botId: bot.id, status: 'running' }).length, 2)
  release()
  const [a, b] = await Promise.all([first, second])
  assert.equal(a.text, 'ok:um')
  assert.equal(b.text, 'ok:dois')
  const rows = h.runner.runtimeDb.listMailbox({ botId: bot.id, status: 'completed' })
  assert.equal(rows.length, 2, 'cada turno deve concluir sua linha do mailbox')
  await h.cleanup()
})

test('T25 mailbox é a entrada durável de todo turno e sobrevive à conclusão', async () => {
  const h = await makeHarness()
  const bot = await h.addBot('Entrada')
  h.responses.push({ text: 'feito', toolCalls: [] })
  const result = await h.runner.runTurn(bot, { prompt: 'x', chatKey: chatKeyForBot(bot.id) })
  const rows = h.runner.runtimeDb.listMailbox({ botId: bot.id })
  assert.equal(rows.length, 1)
  assert.equal(rows[0].kind, 'turn')
  assert.equal(rows[0].ref_id, result.turnId)
  assert.equal(rows[0].status, 'completed')
  await h.cleanup()
})

test('T26 steer fica pendente por execução e confirma ao ser aplicado no próximo passo', async () => {
  const h = await makeHarness()
  const bot = await h.addBot('Steer')
  let firstStarted
  const started = new Promise((resolve) => { firstStarted = resolve })
  let release
  const gate = new Promise((resolve) => { release = resolve })
  let calls = 0
  let guidanceSeen = false
  h.ctx.llm.stream = async function* stream(options) {
    calls += 1
    if (calls === 1) {
      firstStarted()
      await gate
      yield { type: 'block-end', block: { type: 'tool-call', id: 'call-steer', name: 'status_update', arguments: JSON.stringify({ text: 'ajustando' }) } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
      return
    }
    guidanceSeen = String(JSON.stringify(options.messages)).includes('mude a cor para azul')
    yield { type: 'block-end', block: { type: 'text', text: 'cor ajustada' } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
  const running = h.runner.runTurn(bot, { prompt: 'trabalhe', chatKey: chatKeyForBot(bot.id) })
  await Promise.race([started, deadline(2000, 'turno não iniciou')])
  const guidance = h.runner.steerExecution(bot.id, 'mude a cor para azul')
  assert.ok(guidance?.id)
  assert.equal(guidance.executionId, h.runner.activeRuns.get(bot.id).run.id)
  assert.equal(h.durable.getTurn(guidance.executionId).guidance[0].status, 'pending')
  release()
  const result = await running
  assert.equal(result.text, 'cor ajustada')
  assert.equal(guidanceSeen, true, 'a orientação deve entrar no próximo passo do modelo')
  const stored = h.durable.getTurn(guidance.executionId).guidance.find((item) => item.id === guidance.id)
  assert.equal(stored.status, 'applied')
  assert.ok(stored.appliedAt)
  const messages = h.store.getMessages(chatKeyForBot(bot.id), 20)
  const confirmation = messages.find((message) => message.meta?.guidanceApplied && message.meta?.executionId === guidance.executionId)
  assert.ok(confirmation, 'a aplicação deve ser confirmada no chat')
  assert.match(confirmation.text, /mude a cor para azul/)
  const events = h.durable.listEvents({ turnId: guidance.executionId, limit: 200 })
  assert.ok(events.some((event) => event.type === 'guidance.applied'))
  await h.cleanup()
})
