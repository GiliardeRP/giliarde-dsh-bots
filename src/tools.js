import { now, redact, safeJson, sleep } from './util.js'

function textBlock(text) {
  return { type: 'text', text: String(text ?? '') }
}

function imageBlock(ref) {
  return { type: 'image', attachment: ref }
}

function outputFor() {
  return {
    schema: { type: 'object', additionalProperties: true },
    render(_args, value) {
      const blocks = [textBlock(value?.text ?? '')]
      if (value?.image) blocks.push(imageBlock(value.image))
      return blocks
    }
  }
}

function parameters(properties = {}, required = []) {
  return { type: 'object', properties, required, additionalProperties: false }
}

async function saveImageAttachment(attachments, buffer, name) {
  if (!attachments) return null
  try {
    return await attachments.saveImage({ data: buffer, mediaType: 'image/jpeg', name })
  } catch {
    return null
  }
}

export function createComputerTools({ ctx, bot, runner, desktop, store }) {
  const attachments = ctx.get('attachments')

  async function shotText(extra = '') {
    const buffer = await desktop.captureJpeg(1280, 76)
    const artifact = await store.saveArtifact(buffer, 'jpg')
    const image = await saveImageAttachment(attachments, buffer, `computer-${Date.now()}.jpg`)
    const active = await desktop.activeWindow()
    const lines = [extra, active ? `Janela ativa: ${active}` : null, `Display: ${desktop.display ?? '?'}`].filter(Boolean)
    return {
      text: lines.join('\n'),
      image,
      artifact,
      display: { width: 1280, height: 720 },
      activeWindow: active,
      at: now()
    }
  }

  async function perform(kind, args, fn, exec) {
    await runner.acquireComputer(bot, exec)
    const beforeBuffer = await desktop.captureJpeg(960, 55)
    const beforeArtifact = await store.saveArtifact(beforeBuffer, 'jpg')
    const startedAt = now()
    let error = null
    let result
    try {
      await fn()
      result = await shotText()
      if (result?.artifact) runner.noteComputerArtifact(bot.id, result.artifact)
    } catch (err) {
      error = err instanceof Error ? err.message : String(err)
      throw err
    } finally {
      const afterArtifact = result?.artifact ?? null
      store.addAction({
        botId: bot.id,
        kind,
        args: redact(args),
        before: beforeArtifact,
        after: afterArtifact,
        startedAt,
        endedAt: now(),
        ok: !error,
        error
      })
      store.addAudit({
        kind: 'computer',
        botId: bot.id,
        tool: `computer_${kind}`,
        args: redact(args),
        risk: null,
        result: error ? `error: ${error}` : 'ok'
      })
      desktop.touchLock()
    }
    return result
  }

  const tools = []

  tools.push({
    name: 'computer_screenshot',
    description: 'Capture the current X11 desktop and return it as an image. Use this before clicking or typing so coordinates match the latest screen.',
    parameters: parameters({}),
    output: outputFor(),
    isConcurrencySafe: () => false,
    async execute(_args, exec) {
      await runner.acquireComputer(bot, exec)
      const result = await shotText('Captura atual do desktop.')
      if (result?.artifact) runner.noteComputerArtifact(bot.id, result.artifact)
      store.addAudit({ kind: 'computer', botId: bot.id, tool: 'computer_screenshot', args: {}, risk: null, result: 'ok' })
      return { ...result, text: result.text }
    }
  })

  tools.push({
    name: 'computer_mouse',
    description: 'Move or click the mouse on the X11 desktop. Coordinates are pixels in the most recent screenshot (1280x720 space). action=move|click|double_click|right_click|middle_click|triple_click|drag.',
    parameters: parameters({
      action: { type: 'string', enum: ['move', 'click', 'double_click', 'right_click', 'middle_click', 'triple_click', 'drag'] },
      x: { type: 'integer', minimum: 0 },
      y: { type: 'integer', minimum: 0 },
      startX: { type: 'integer', minimum: 0 },
      startY: { type: 'integer', minimum: 0 }
    }, ['action']),
    output: outputFor(),
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      const result = await perform('mouse', args, () => desktop.mouse(args.action, args), exec)
      return { ...result, text: `Mouse: ${args.action} em x=${args.x ?? '?'} y=${args.y ?? '?'}.\n${result.text}` }
    }
  })

  tools.push({
    name: 'computer_type',
    description: 'Type text into the focused window on the X11 desktop. Use computer_screenshot first to verify focus.',
    parameters: parameters({ text: { type: 'string' } }, ['text']),
    output: outputFor(),
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      const text = String(args.text ?? '')
      const result = await perform('type', { chars: text.length }, () => desktop.type(text), exec)
      return { ...result, text: `Digitados ${text.length} caracteres.\n${result.text}` }
    }
  })

  tools.push({
    name: 'computer_key',
    description: 'Press a key or key combination on the X11 desktop, e.g. Return, Tab, Escape, ctrl+l, alt+F4.',
    parameters: parameters({ keys: { type: 'string' } }, ['keys']),
    output: outputFor(),
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      const result = await perform('key', args, () => desktop.key(args.keys), exec)
      return { ...result, text: `Tecla: ${args.keys}.\n${result.text}` }
    }
  })

  tools.push({
    name: 'computer_scroll',
    description: 'Scroll up/down/left/right at the current pointer position on the X11 desktop.',
    parameters: parameters({
      direction: { type: 'string', enum: ['up', 'down', 'left', 'right'] },
      amount: { type: 'integer', minimum: 1, maximum: 30 }
    }, ['direction']),
    output: outputFor(),
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      const result = await perform('scroll', args, () => desktop.scroll(args.direction, args.amount ?? 3), exec)
      return { ...result, text: `Scroll ${args.direction} x${args.amount ?? 3}.\n${result.text}` }
    }
  })

  tools.push({
    name: 'computer_open_app',
    description: 'Open an application or the browser on the X11 desktop. Use app="browser" with url to open a site in Chrome. Otherwise pass an executable/desktop command.',
    parameters: parameters({
      app: { type: 'string' },
      url: { type: 'string' },
      args: { type: 'array', items: { type: 'string' } }
    }),
    output: outputFor(),
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      const result = await perform('open_app', args, async () => {
        await desktop.openApp({ app: args.app, url: args.url, args: args.args })
        await sleep(1500)
      }, exec)
      return { ...result, text: `Aplicativo aberto: ${args.app || 'browser'}${args.url ? ` (${args.url})` : ''}.\n${result.text}` }
    }
  })

  tools.push({
    name: 'computer_windows',
    description: 'List or focus desktop windows. action=list returns titles; action=focus brings a window to the front by title or id.',
    parameters: parameters({
      action: { type: 'string', enum: ['list', 'focus'] },
      id: { type: 'string' },
      title: { type: 'string' }
    }, ['action']),
    output: outputFor(),
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      await runner.acquireComputer(bot, exec)
      if (args.action === 'focus') {
        await desktop.focusWindow({ id: args.id, title: args.title })
        return { ...(await shotText(`Foco na janela ${args.title ?? args.id}.`)), text: `Foco aplicado.\nJanela ativa: ${await desktop.activeWindow() ?? '?'}` }
      }
      const windows = await desktop.listWindows()
      const text = windows.length === 0
        ? 'Nenhuma janela visível.'
        : windows.map((win, index) => `${index + 1}. [${win.id}] ${win.title}`).join('\n')
      return { ...(await shotText(`Janelas (${windows.length}):\n${text}`)), text: `Janelas (${windows.length}):\n${text}` }
    }
  })

  tools.push({
    name: 'computer_wait',
    description: 'Wait for the desktop to settle, then capture a fresh screenshot. Maximum 10 seconds.',
    parameters: parameters({ ms: { type: 'integer', minimum: 100, maximum: 10000 } }),
    output: outputFor(),
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      await runner.acquireComputer(bot, exec)
      const ms = Math.min(10000, Math.max(100, Number(args.ms) || 1500))
      await sleep(ms)
      const result = await shotText(`Aguardo ${ms}ms.`)
      if (result?.artifact) runner.noteComputerArtifact(bot.id, result.artifact)
      return result
    }
  })

  tools.push({
    name: 'computer_release',
    description: 'Release the desktop lock when you are done using the computer, so another bot or the human can use it.',
    parameters: parameters({}),
    output: outputFor(),
    isConcurrencySafe: () => false,
    async execute() {
      await runner.releaseComputer(bot.id, 'liberado pelo bot')
      return { text: 'Controle do desktop liberado.', image: null, at: now() }
    }
  })

  return tools
}
