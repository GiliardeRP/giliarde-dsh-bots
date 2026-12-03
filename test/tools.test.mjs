import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { makeHarness } from './harness.mjs'
import { withFileLock, atomicWriteFile } from '../src/file-locks.js'

test('T35 read_many lê vários arquivos em uma chamada com cabeçalhos e limites', async () => {
  const h = await makeHarness()
  const bot = await h.addBot('Leitor')
  const tools = h.runner.buildTools(bot)
  await fs.mkdir(h.store.sharedWorkspace(), { recursive: true })
  const a = path.join(h.store.sharedWorkspace(), 'a.txt')
  const b = path.join(h.store.sharedWorkspace(), 'b.txt')
  await fs.writeFile(a, 'um\ndois\ntres', 'utf8')
  await fs.writeFile(b, 'alfa\nbeta', 'utf8')
  const out = await tools.get('read_many').execute({ paths: [a, b], limit: 2 })
  assert.match(out.text, /um\ndois/)
  assert.doesNotMatch(out.text, /tres/)
  assert.match(out.text, /alfa\nbeta/)
  assert.equal(tools.get('read_many').replaySafe, true)
  await h.cleanup()
})

test('T36 edit concorrente serializa por lock e não perde atualização', async () => {
  const h = await makeHarness()
  const bot = await h.addBot('Locks')
  const tools = h.runner.buildTools(bot)
  await fs.mkdir(h.store.sharedWorkspace(), { recursive: true })
  const file = path.join(h.store.sharedWorkspace(), 'concorrente.txt')
  await fs.writeFile(file, 'a\nb', 'utf8')
  await Promise.all([
    tools.get('edit').execute({ path: file, ancora: 'a', substituicao: 'A' }),
    tools.get('edit').execute({ path: file, ancora: 'b', substituicao: 'B' })
  ])
  assert.equal(await fs.readFile(file, 'utf8'), 'A\nB')
  const entries = await fs.readdir(h.store.sharedWorkspace())
  assert.equal(entries.some((name) => name.includes('.tmp-')), false, 'não deve sobrar arquivo temporário')
  await h.cleanup()
})

test('T37 lock de arquivo respeita timeout sem liberar a seção crítica', async () => {
  const dir = await fs.mkdtemp(path.join(process.env.TMPDIR || '/tmp', 'dsh-lock-'))
  const file = path.join(dir, 'x.txt')
  await atomicWriteFile(file, 'inicial')
  let release
  const held = withFileLock(file, async () => {
    await new Promise((resolve) => { release = resolve })
  })
  await new Promise((resolve) => setTimeout(resolve, 10))
  await assert.rejects(
    withFileLock(file, async () => {}, { timeoutMs: 20 }),
    /timeout aguardando lock/
  )
  release()
  await held
  await fs.rm(dir, { recursive: true, force: true })
})

test('T38 contexto antigo é compactado em resumo e os passos recentes permanecem', async () => {
  const h = await makeHarness()
  const bot = await h.addBot('Compacto')
  for (let i = 0; i < 12; i += 1) {
    h.runner.rememberTurn({ id: `turn-${i}`, threadId: 'thread-compact', kind: 'direct' }, { text: `passo-${i}` })
  }
  const context = h.runner.runtimeDb.getContext('thread', 'thread-compact')
  assert.equal(context.turns.length, 8)
  assert.equal(context.turns[0].turnId, 'turn-4')
  assert.match(context.summary, /passo-0/)
  assert.match(context.summary, /passo-3/)
  const block = h.runner.contextBlock({ threadId: 'thread-compact', jobId: null })
  assert.match(block, /Resumo compactado desta thread/)
  assert.match(block, /passo-0/)
  assert.doesNotMatch(block, /passo-3\s*$/)
  assert.match(block, /passo-11/)
  await h.cleanup()
})
