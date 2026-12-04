import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { BotsStore, defaultBot } from '../src/store.js'
import { DurableRuntime } from '../src/durable.js'
import { BotRunner } from '../src/agent-runner.js'

export async function makeHarness({ config = {} } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-v2-'))
  const store = new BotsStore(root)
  await store.load()
  const durable = new DurableRuntime(root)
  await durable.load()
  const calls = []
  const responses = []
  const ctx = {
    llm: {
      async *stream(options) {
        calls.push({ system: options.system ?? '', messages: options.messages ?? [] })
        const next = responses.shift() ?? { text: 'ok', toolCalls: [] }
        if (next.text) yield { type: 'block-end', block: { type: 'text', text: next.text } }
        if (next.usage) yield { type: 'usage', usage: next.usage }
        for (const call of next.toolCalls ?? []) yield { type: 'block-end', block: { type: 'tool-call', id: call.id, name: call.name, arguments: JSON.stringify(call.arguments ?? {}) } }
        yield { type: 'finish', reason: { kind: next.toolCalls?.length ? 'tool-calls' : 'stop' } }
      }
    },
    get() { return null }
  }
  async function addBot(name = 'Agent', patch = {}) {
    const bot = defaultBot({ name, computerUse: false, ...patch })
    store.upsertBot(bot)
    await store.save?.()
    return bot
  }
  const runner = new BotRunner({ ctx, store, desktop: null, bus: { broadcast() {} }, config: { turnSoftCap: 12, interbotDepth: 8, ...config }, confirmations: { request: async () => true, list: () => [], denyAll() {} }, durable, logger: null })
  return { root, store, durable, runner, ctx, calls, responses, addBot, cleanup: async () => { await durable.close(); await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }) } }
}
