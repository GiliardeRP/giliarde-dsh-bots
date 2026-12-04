import { BotsStore, chatKeyForBot, defaultMessage } from './src/store.js'
import { DurableRuntime } from './src/durable.js'
import { DesktopManager } from './src/desktop.js'
import { ConfirmationQueue } from './src/policies.js'
import { BotRunner } from './src/agent-runner.js'
import { GroupRunner } from './src/group-runner.js'
import { RoutineRunner } from './src/routines.js'
import { BotsApi } from './src/api.js'
import os from 'node:os'
import path from 'node:path'
import { existsSync, readFileSync } from 'node:fs'
import { ensureDir, now, redact } from './src/util.js'

const packageJson = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'))
export const name = 'bots'
export const version = packageJson.version
export const inject = [
  'llm',
  'web',
  'attachments',
  'webServer',
  'connection',
  'sessionQuery',
  'workspaceFiles',
  'sandboxPolicy'
]

function defaults(config = {}) {
  const openclawChrome = path.join(os.homedir(), '.openclaw', 'browser', 'chrome-linux64', 'chrome')
  const openclawProfile = path.join(os.homedir(), '.openclaw', 'browser', 'gui-profile')
  const localChrome = existsSync(openclawChrome)
    ? `${openclawChrome} --no-sandbox --disable-dev-shm-usage --user-data-dir=${openclawProfile}`
    : ''
  return {
    dataRoot: config.dataRoot ?? path.join(os.homedir(), '.dsh', 'bots'),
    display: config.display ?? null,
    geometry: config.geometry ?? '1920x1080',
    browserCommand: config.browserCommand ?? process.env.DSH_BOTS_BROWSER ?? localChrome,
    turnTimeoutMs: Number(config.turnTimeoutMs) || 600000,
    turnSoftCap: Number(config.turnSoftCap) || 12,
    legacyStepLimit: config.legacyStepLimit === true,
    hardMaxSteps: Number(config.hardMaxSteps) || 0,
    taskBudget: {
      enabled: config.taskBudget?.enabled !== false,
      ...(config.taskBudget ?? {})
    },
    approvalTimeoutMs: Number(config.approvalTimeoutMs) || 300000,
    interbotTimeoutMs: Number(config.interbotTimeoutMs) || 600000,
    toolTimeoutMs: Number(config.toolTimeoutMs) || 120000,
    lockIdleTimeoutMs: Number(config.lockIdleTimeoutMs) || 120000,
    lockWaitTimeoutMs: Number(config.lockWaitTimeoutMs) || 180000,
    fileLockTimeoutMs: Number(config.fileLockTimeoutMs) || 120000,
    maxGroupBotMessages: Number(config.maxGroupBotMessages) || 12,
    maxQueuedTurnsPerBot: Number(config.maxQueuedTurnsPerBot) || 50,
    maxCommunicationPerTurn: Number(config.maxCommunicationPerTurn) || 20,
    maxConcurrentTurnsPerBot: Number(config.maxConcurrentTurnsPerBot) || 1
  }
}

export async function apply(ctx, rawConfig = {}) {
  const config = defaults(rawConfig)
  ctx.logger?.info?.(`bots: iniciando (${config.dataRoot})`)
  await ensureDir(config.dataRoot)
  const store = new BotsStore(config.dataRoot)
  await store.load()
  const durable = new DurableRuntime(config.dataRoot, { logger: ctx.logger })
  await durable.load()
  durable.markOrphans()

  const clients = new Set()
  const bus = {
    broadcast(event) {
      for (const listener of clients) {
        try { listener(event) } catch {}
      }
    },
    subscribe(listener) {
      clients.add(listener)
      return () => clients.delete(listener)
    }
  }

  const desktop = new DesktopManager({
    rootDir: config.dataRoot,
    display: config.display,
    geometry: config.geometry,
    browserCommand: config.browserCommand,
    lockIdleTimeoutMs: config.lockIdleTimeoutMs,
    lockWaitTimeoutMs: config.lockWaitTimeoutMs,
    idleStopMs: config.desktopIdleStopMs,
    emit: (event) => bus.broadcast(event),
    logger: ctx.logger
  })

  const confirmations = new ConfirmationQueue({
    emit: (event) => bus.broadcast(event),
    store,
    durable,
    logger: ctx.logger,
    timeoutMs: config.approvalTimeoutMs
  })

  const restoredApprovals = confirmations.restore()
  if (restoredApprovals > 0) ctx.logger?.info?.(`bots: ${restoredApprovals} aprovação(ões) restaurada(s)`)

  const runner = new BotRunner({
    ctx,
    store,
    desktop,
    bus,
    config,
    confirmations,
    durable,
    logger: ctx.logger
  })

  const groups = new GroupRunner({
    runner,
    store,
    bus,
    config,
    logger: ctx.logger
  })

  const routines = new RoutineRunner({
    store,
    runner,
    bus,
    logger: ctx.logger
  })
  routines.start()

  desktop.onHumanActivity = () => {
    const holder = desktop.holder
    if (!holder?.botId) return
    const bot = store.getBot(holder.botId)
    store.addAudit({
      kind: 'human-takeover',
      botId: holder.botId,
      tool: 'desktop',
      args: {},
      risk: 'human-activity',
      result: 'bot pausado automaticamente'
    })
    if (bot) {
      bot.paused = true
      store.upsertBot(bot)
    }
    runner.cancelTurn(holder.botId)
    runner.setStatus(holder.botId, 'paused', { task: 'humano assumiu o desktop', error: null })
    desktop.takeover()
    bus.broadcast({ type: 'desktop.human', human: true, botId: holder.botId, botName: bot?.name ?? '' })
    bus.broadcast({ type: 'notice', level: 'warning', text: `Atividade humana detectada: ${bot?.name ?? 'bot'} foi pausado e o controle passou para você.` })
  }

  const api = new BotsApi({
    ctx,
    store,
    runner,
    groups,
    desktop,
    confirmations,
    durable,
    config,
    version,
    logger: ctx.logger
  })

  const unsubscribeApi = api.register()
  const unsubscribeBus = bus.subscribe((event) => api.broadcastEvent(event))

  // Recupera turnos/filas duráveis depois que o runtime e a API estão montados.
  void runner.recover().catch((error) => ctx.logger?.warn?.(`bots: recuperação falhou: ${String(error)}`))

  ctx.effect(() => async () => {
    unsubscribeBus()
    unsubscribeApi()
    groups.dispose()
    routines.dispose()
    await runner.dispose()
    await durable.close()
    await desktop.stop()
    await store.close()
    clients.clear()
  }, 'bots lifecycle')

  // Proactive autonomy: a slow timer lets an idle proactive bot act on its own.
  const proactiveTimer = setInterval(() => {
    if (runner.killSwitch) return
    for (const bot of store.listBots()) {
      if (bot.autonomy !== 'proactive' || bot.paused) continue
      const status = runner.statusFor(bot)
      if (status.status !== 'idle') continue
      const last = bot.lastActivityAt ?? 0
      if (now() - last < 15 * 60 * 1000) continue
      const prompt = `[AUTONOMIA PROATIVA]
Você está ocioso há mais de 15 minutos. Se houver algo útil e seguro que possa fazer sozinho agora (organizar uma ideia, pesquisar algo do seu interesse, preparar um rascunho), faça e depois escreva uma breve mensagem para o humano contando o que fez. Se não houver nada útil, responda exatamente: PASS`
      runner.runTurn(bot, { prompt, kind: 'proactive' })
        .then((result) => {
          const text = String(result.text ?? '').trim()
          if (!text || /^PASS[\s.!]*$/iu.test(text)) return
          const message = store.addMessage(defaultMessage({
            chatKey: chatKeyForBot(bot.id),
            botId: bot.id,
            author: { type: 'bot', id: bot.id, name: bot.name },
            text: redact(text),
            attachments: result.artifact ? [{ kind: 'screenshot', artifact: result.artifact, url: `/bots-api/artifacts/${result.artifact}` }] : [],
            meta: { proactive: true, usage: result.usage }
          }))
          bus.broadcast({ type: 'message', message })
        })
        .catch(() => {})
    }
  }, 5 * 60 * 1000)
  proactiveTimer.unref?.()

  ctx.effect(() => () => clearInterval(proactiveTimer), 'bots proactive timer')

  ctx.logger?.info?.('bots: pronto (aba/painel + API /bots-api)')
}
