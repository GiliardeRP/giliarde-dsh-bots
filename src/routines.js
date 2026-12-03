import { chatKeyForBot, defaultMessage } from './store.js'
import { now } from './util.js'

function zonedParts(ts, timeZone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
  }).formatToParts(new Date(ts))
  const get = (type) => Number(parts.find((part) => part.type === type)?.value)
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour') % 24, minute: get('minute') }
}

function zoneOffset(ts, timeZone) {
  const p = zonedParts(ts, timeZone)
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - ts
}

function zonedToUtc(timeZone, year, month, day, hour, minute) {
  const guess = Date.UTC(year, month - 1, day, hour, minute, 0, 0)
  let offset = zoneOffset(guess, timeZone)
  let ts = guess - offset
  offset = zoneOffset(ts, timeZone)
  return guess - offset
}

export function nextRunAt(routine, from = Date.now()) {
  if (!routine?.enabled) return null
  if (routine.type === 'every') return from + Math.max(60, Number(routine.everySeconds) || 3600) * 1000
  if (routine.type === 'at') {
    const at = Date.parse(routine.at ?? '')
    return Number.isFinite(at) && at > from ? at : null
  }
  const [hour, minute] = String(routine.time ?? '09:00').split(':').map(Number)
  const h = Number.isFinite(hour) ? Math.min(23, Math.max(0, hour)) : 9
  const m = Number.isFinite(minute) ? Math.min(59, Math.max(0, minute)) : 0
  const timeZone = routine.timeZone || 'America/Bahia'
  let local
  try { local = zonedParts(from, timeZone) } catch { local = zonedParts(from, 'UTC') }
  for (let offset = 0; offset < 15; offset += 1) {
    const base = new Date(Date.UTC(local.year, local.month - 1, local.day + offset))
    const y = base.getUTCFullYear()
    const mo = base.getUTCMonth() + 1
    const d = base.getUTCDate()
    const iso = base.getUTCDay() === 0 ? 7 : base.getUTCDay()
    if (routine.type === 'weekly') {
      const days = Array.isArray(routine.weekdays) && routine.weekdays.length ? routine.weekdays.map(Number) : [1, 2, 3, 4, 5]
      if (!days.includes(iso)) continue
    }
    const ts = zonedToUtc(timeZone, y, mo, d, h, m)
    if (ts > from) return ts
  }
  return null
}

export class RoutineRunner {
  constructor({ store, runner, bus, logger }) {
    this.store = store
    this.runner = runner
    this.bus = bus
    this.logger = logger
    this.timer = null
    this.active = new Set()
  }

  start() {
    if (this.timer) return
    this.timer = setInterval(() => void this.tick(), 20000)
    this.timer.unref?.()
    setTimeout(() => void this.tick(), 5000).unref?.()
  }

  async tick() {
    if (this.runner.killSwitch) return
    for (const routine of this.store.listRoutines()) {
      if (!routine.enabled) continue
      const due = Number(routine.nextRunAt) || 0
      if (due > now()) continue
      const bot = this.store.getBot(routine.botId)
      if (!bot) continue
      const next = nextRunAt(routine, now())
      routine.nextRunAt = next
      routine.updatedAt = now()
      if (routine.type === 'at') routine.enabled = false
      this.store.upsertRoutine(routine)
      this.bus.broadcast({ type: 'routine.updated', routine })
      if (bot.paused || this.active.has(routine.id)) continue
      this.active.add(routine.id)
      void this.execute(routine, bot).finally(() => this.active.delete(routine.id))
    }
  }

  async execute(routine, bot) {
    const prompt = `[ROTINA "${routine.name}"]\n${routine.prompt}\n\nExecute a rotina agora. Se for usar ferramentas, use. No fim, relate em poucas palavras o resultado.`
    try {
      const result = await this.runner.runTurn(bot, { prompt, kind: 'routine', threadId: `routine:${routine.id}` })
      routine.lastRunAt = now()
      routine.lastResult = String(result.text ?? '').slice(0, 2000)
      routine.updatedAt = now()
      this.store.upsertRoutine(routine)
      const message = this.store.addMessage(defaultMessage({
        chatKey: chatKeyForBot(bot.id),
        botId: bot.id,
        author: { type: 'bot', id: bot.id, name: bot.name },
        text: result.text || 'Rotina executada.',
        attachments: result.artifact ? [{ kind: 'screenshot', artifact: result.artifact, url: `/bots-api/artifacts/${result.artifact}` }] : [],
        meta: { turnId: result.turnId, routineId: routine.id, usage: result.usage, trace: result.trace }
      }))
      this.bus.broadcast({ type: 'message', message })
      this.bus.broadcast({ type: 'routine.updated', routine })
    } catch (error) {
      routine.lastRunAt = now()
      routine.lastResult = `Erro: ${error instanceof Error ? error.message : String(error)}`
      routine.updatedAt = now()
      this.store.upsertRoutine(routine)
      this.bus.broadcast({ type: 'routine.updated', routine })
      this.logger?.warn?.(`bots: rotina ${routine.name} falhou: ${String(error)}`)
    }
  }

  dispose() {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    this.active.clear()
  }
}
