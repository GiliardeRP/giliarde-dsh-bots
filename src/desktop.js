import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import net from 'node:net'
import path from 'node:path'
import { ensureDir, now, parseCommandLine, sleep } from './util.js'

function runProcess(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      env: options.env ?? process.env,
      stdio: ['ignore', 'pipe', 'pipe']
    })
    const stdout = []
    const stderr = []
    let stdoutBytes = 0
    const limit = options.maxBuffer ?? 60 * 1024 * 1024
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      child.kill('SIGKILL')
      reject(new Error(`${command} timed out after ${options.timeoutMs ?? 30000}ms`))
    }, options.timeoutMs ?? 30000)
    timer.unref?.()
    child.stdout.on('data', (chunk) => {
      stdoutBytes += chunk.length
      if (stdoutBytes > limit) {
        child.kill('SIGKILL')
        return
      }
      stdout.push(chunk)
    })
    child.stderr.on('data', (chunk) => {
      if (stderr.length < 50) stderr.push(chunk)
    })
    child.on('error', (error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', (code, signal) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (code === 0) {
        resolve({ stdout: Buffer.concat(stdout), stderr: Buffer.concat(stderr).toString('utf8'), code, signal })
      } else {
        reject(new Error(`${command} exited ${code ?? signal}: ${Buffer.concat(stderr).toString('utf8').slice(0, 1200)}`))
      }
    })
    if (options.signal) {
      const abort = () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        child.kill('SIGKILL')
        reject(options.signal.reason ?? new Error('aborted'))
      }
      if (options.signal.aborted) abort()
      else options.signal.addEventListener('abort', abort, { once: true })
    }
  })
}

async function findFreeDisplay(start = 99, end = 199) {
  for (let n = start; n <= end; n += 1) {
    try {
      await fs.access(`/tmp/.X11-unix/X${n}`)
    } catch {
      return n
    }
  }
  throw new Error(`nenhum display X11 livre entre :${start} e :${end}`)
}

async function waitFor(predicate, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await predicate()) return
    await sleep(150)
  }
  throw new Error(`timeout esperando ${label}`)
}

function asDisplay(value) {
  const text = String(value ?? '').trim()
  if (!text) return null
  const match = /^:(\d+)$/u.exec(text)
  return match ? { display: `:${match[1]}`, number: Number(match[1]) } : null
}

export class DesktopManager {
  constructor(options) {
    this.rootDir = options.rootDir
    this.configuredDisplay = options.display ?? null
    this.geometry = options.geometry ?? '1920x1080'
    this.browserCommand = options.browserCommand ?? ''
    this.emit = options.emit ?? (() => {})
    this.logger = options.logger ?? console
    this.lockIdleTimeoutMs = options.lockIdleTimeoutMs ?? 120000
    this.lockWaitTimeoutMs = options.lockWaitTimeoutMs ?? 180000
    this.idleStopMs = options.idleStopMs ?? 120000
    this.lastUsedAt = 0
    this.idleStopTimer = null
    this.display = null
    this.displayNumber = null
    this.screenWidth = 1920
    this.screenHeight = 1080
    this.externalDesktop = false
    this.started = false
    this.startPromise = null
    this.vncProcess = null
    this.sessionProcess = null
    this.monitorProcess = null
    this.monitorBuffer = ''
    this.pointerTimer = null
    this.lastPointer = null
    this.human = false
    this.holder = null
    this.queue = []
    this.lastClick = null
    this.botActionUntil = 0
    this.watchdog = null
    this.artifactCount = 0
    this.onHumanActivity = null
    this.frameListeners = new Set()
    this.lastFrame = null
    this.lastBlankCheck = 0
    this.frameBusy = false
  }

  env(extra = {}) {
    return {
      ...process.env,
      DISPLAY: this.display,
      XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR ?? '/run/user/1000',
      DBUS_SESSION_BUS_ADDRESS: process.env.DBUS_SESSION_BUS_ADDRESS ?? 'unix:path=/run/user/1000/bus',
      ...extra
    }
  }

  async ensureStarted() {
    if (this.started) return
    if (this.startPromise) return this.startPromise
    this.startPromise = this.startInternal().finally(() => {
      this.startPromise = null
    })
    return this.startPromise
  }

  async startInternal() {
    if (this.configuredDisplay) {
      const parsed = asDisplay(this.configuredDisplay)
      if (!parsed) throw new Error(`display inválido: ${this.configuredDisplay}`)
      try {
        await runProcess('xdpyinfo', ['-display', parsed.display], { timeoutMs: 4000 })
        this.display = parsed.display
        this.displayNumber = parsed.number
        this.externalDesktop = true
        this.started = true
        await this.refreshGeometry()
        this.emit({ type: 'desktop.ready', desktop: this.state() })
        return
      } catch {
        this.logger.warn?.(`bots: display ${parsed.display} não respondeu; iniciando desktop gerenciado`)
      }
    }

    const number = this.configuredDisplay ? asDisplay(this.configuredDisplay)?.number ?? await findFreeDisplay() : await findFreeDisplay()
    const display = `:${number}`
    const vncPort = await new Promise((resolve, reject) => {
      const server = net.createServer()
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => {
        const port = server.address().port
        server.close(() => resolve(port))
      })
    })
    const logDir = path.join(this.rootDir, 'logs')
    await ensureDir(logDir)
    const vncLog = await fs.open(path.join(logDir, 'xtigervnc.log'), 'a')
    const args = [
      display,
      '-geometry', this.geometry,
      '-depth', '24',
      '-localhost', 'yes',
      '-rfbport', String(vncPort),
      '-SecurityTypes', 'None',
      '-nolisten', 'tcp'
    ]
    this.vncProcess = spawn('Xtigervnc', args, {
      env: this.env(),
      stdio: ['ignore', vncLog.fd, vncLog.fd],
      detached: false
    })
    this.vncProcess.on('exit', () => {
      if (this.started) {
        this.started = false
        this.emit({ type: 'desktop.down', reason: 'Xtigervnc encerrou' })
      }
    })
    await vncLog.close()
    await waitFor(async () => {
      try {
        await runProcess('xdpyinfo', ['-display', display], { timeoutMs: 1500 })
        return true
      } catch {
        return false
      }
    }, 10000, `X11 ${display}`)

    this.display = display
    this.displayNumber = number
    const sessionLog = await fs.open(path.join(logDir, 'xfce.log'), 'a')
    this.sessionProcess = spawn('startxfce4', [], {
      env: this.env(),
      stdio: ['ignore', sessionLog.fd, sessionLog.fd],
      detached: false
    })
    this.sessionProcess.on('exit', () => {
      if (this.started) {
        this.started = false
        this.emit({ type: 'desktop.down', reason: 'startxfce4 encerrou' })
      }
    })
    await sessionLog.close()

    await waitFor(async () => {
      try {
        const result = await runProcess('xdotool', ['search', '--onlyvisible', '--class', 'xfce4-panel'], {
          env: this.env(),
          timeoutMs: 2000
        })
        return result.stdout.toString('utf8').trim().length > 0
      } catch {
        return false
      }
    }, 15000, 'painel XFCE').catch(() => {})

    this.started = true
    this.lastUsedAt = now()
    await this.refreshGeometry()
    await this.disableBlanking()
    this.startPointerMonitor()
    this.startMonitor()
    this.startWatchdog()
    this.startIdleStop()
    this.emit({ type: 'desktop.ready', desktop: this.state() })
  }

  startMonitor() {
    if (!this.started || this.externalDesktop) return
    if (this.monitorProcess) return
    try {
      this.monitorProcess = spawn('xinput', ['test-xi2', '--root'], {
        env: this.env(),
        stdio: ['ignore', 'pipe', 'pipe']
      })
      this.monitorProcess.stdout.on('data', (chunk) => this.consumeMonitor(chunk.toString('utf8')))
      this.monitorProcess.stderr.on('data', (chunk) => this.consumeMonitor(chunk.toString('utf8')))
      this.monitorProcess.on('exit', () => { this.monitorProcess = null })
      this.monitorProcess.on('error', () => { this.monitorProcess = null })
    } catch {
      this.monitorProcess = null
    }
  }

  async refreshGeometry() {
    try {
      const result = await runProcess('xdotool', ['getdisplaygeometry'], { env: this.env(), timeoutMs: 3000 })
      const [width, height] = result.stdout.toString('utf8').trim().split(/\s+/u).map(Number)
      if (Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0) {
        this.screenWidth = width
        this.screenHeight = height
      }
    } catch {}
  }

  startPointerMonitor() {
    if (this.pointerTimer) return
    this.lastPointer = null
    this.pointerTimer = setInterval(() => void this.pollPointer(), 650)
    this.pointerTimer.unref?.()
  }

  async pollPointer() {
    if (!this.started || this.human || !this.holder) {
      this.lastPointer = null
      return
    }
    try {
      const result = await runProcess('xdotool', ['getmouselocation', '--shell'], { env: this.env(), timeoutMs: 2500 })
      const text = result.stdout.toString('utf8')
      const x = Number(/X=(-?\d+)/u.exec(text)?.[1])
      const y = Number(/Y=(-?\d+)/u.exec(text)?.[1])
      if (!Number.isFinite(x) || !Number.isFinite(y)) return
      const previous = this.lastPointer
      this.lastPointer = { x, y, at: now() }
      if (!previous) return
      if (Date.now() < this.botActionUntil) return
      if (Math.abs(x - previous.x) > 3 || Math.abs(y - previous.y) > 3) {
        this.onHumanActivity?.()
      }
    } catch {}
  }

  consumeMonitor(text) {
    this.monitorBuffer = `${this.monitorBuffer}${text}`.slice(-8000)
    if (!/(RawMotion|RawButtonPress|RawKeyPress)/u.test(text)) return
    if (Date.now() < this.botActionUntil) return
    if (!this.holder || this.human) return
    this.onHumanActivity?.()
  }

  startIdleStop() {
    if (this.idleStopTimer) return
    this.idleStopTimer = setInterval(() => {
      if (!this.started || this.externalDesktop || this.human || this.holder || this.queue.length > 0) return
      if (now() - this.lastUsedAt < this.idleStopMs) return
      this.stop().catch(() => {})
      this.emit({ type: 'desktop.stopped', reason: 'ocioso' })
    }, 15000)
    this.idleStopTimer.unref?.()
  }

  startWatchdog() {
    if (this.watchdog) return
    this.watchdog = setInterval(() => {
      if (!this.holder) return
      if (Date.now() - this.holder.lastTouch > this.lockIdleTimeoutMs) {
        this.forceRelease('timeout de inatividade')
      }
    }, 5000)
    this.watchdog.unref?.()
  }

  async disableBlanking() {
    if (!this.display) return
    await runProcess('xset', ['-display', this.display, 's', 'off'], { env: this.env(), timeoutMs: 3000 }).catch(() => {})
    await runProcess('xset', ['-display', this.display, 's', 'noblank'], { env: this.env(), timeoutMs: 3000 }).catch(() => {})
    await runProcess('xset', ['-display', this.display, '-dpms'], { env: this.env(), timeoutMs: 3000 }).catch(() => {})
    this.lastBlankCheck = Date.now()
  }

  async wakeDisplay(force = false) {
    if (!this.display) return
    if (!force && Date.now() - this.lastBlankCheck < 30000) return
    this.lastBlankCheck = Date.now()
    await runProcess('xset', ['-display', this.display, 's', 'reset'], { env: this.env(), timeoutMs: 3000 }).catch(() => {})
    await runProcess('xset', ['-display', this.display, 's', 'off'], { env: this.env(), timeoutMs: 3000 }).catch(() => {})
  }

  async importShot(args) {
    return await runProcess('import', ['-display', this.display, '-window', 'root', ...args], {
      env: this.env(),
      timeoutMs: 15000,
      maxBuffer: 32 * 1024 * 1024
    })
  }

  async captureJpeg(width = 1280, quality = 72) {
    if (!this.started) throw new Error('desktop desligado')
    await this.wakeDisplay()
    const resize = `${Math.max(320, Number(width) || 1280)}x`
    const args = ['-resize', resize, '-strip', '-quality', String(quality), 'jpg:-']
    const result = await this.importShot(args)
    if (result.stdout.length > 8000) return result.stdout
    await this.wakeDisplay(true)
    const retry = await this.importShot(args)
    return retry.stdout.length > result.stdout.length ? retry.stdout : result.stdout
  }

  async captureJpegLegacy(width = 1280, quality = 72) {
    if (!this.started) throw new Error('desktop desligado')
    const resize = `${Math.max(320, Number(width) || 1280)}x`
    const xwd = spawn('xwd', ['-display', this.display, '-root', '-silent'], {
      env: this.env(),
      stdio: ['ignore', 'pipe', 'pipe']
    })
    const convert = spawn('convert', ['xwd:-', '-resize', resize, '-strip', '-quality', String(quality), 'jpg:-'], {
      env: this.env(),
      stdio: ['pipe', 'pipe', 'pipe']
    })
    xwd.stdout.pipe(convert.stdin)
    const chunks = []
    const errors = []
    let bytes = 0
    const done = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        xwd.kill('SIGKILL')
        convert.kill('SIGKILL')
        reject(new Error('timeout capturando tela'))
      }, 15000)
      timer.unref?.()
      convert.stdout.on('data', (chunk) => {
        bytes += chunk.length
        if (bytes > 30 * 1024 * 1024) {
          xwd.kill('SIGKILL')
          convert.kill('SIGKILL')
          return
        }
        chunks.push(chunk)
      })
      convert.stderr.on('data', (chunk) => errors.push(chunk))
      convert.on('error', (error) => {
        clearTimeout(timer)
        reject(error)
      })
      xwd.on('error', (error) => {
        clearTimeout(timer)
        reject(error)
      })
      convert.on('close', (code) => {
        clearTimeout(timer)
        if (code === 0 && chunks.length > 0) resolve(Buffer.concat(chunks))
        else reject(new Error(`captura falhou: ${Buffer.concat(errors).toString('utf8').slice(0, 800)}`))
      })
    })
    return done
  }

  async capturePng() {
    await this.ensureStarted()
    await this.wakeDisplay()
    const result = await this.importShot(['png:-'])
    if (result.stdout.length > 25000) return result.stdout
    await this.wakeDisplay(true)
    const retry = await this.importShot(['png:-'])
    return retry.stdout.length > result.stdout.length ? retry.stdout : result.stdout
  }

  async saveShot(kind = 'jpg') {
    const buffer = kind === 'png' ? await this.capturePng() : await this.captureJpeg(1280, 75)
    const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}.${kind}`
    const file = path.join(this.rootDir, 'artifacts', id)
    await ensureDir(path.dirname(file))
    await fs.writeFile(file, buffer, { mode: 0o600 })
    return id
  }

  async xdotool(args, options = {}) {
    await this.ensureStarted()
    this.lastUsedAt = now()
    this.botActionUntil = Date.now() + 800
    try {
      return await runProcess('xdotool', args, {
        env: this.env(),
        timeoutMs: options.timeoutMs ?? 15000,
        signal: options.signal
      })
    } finally {
      this.botActionUntil = Date.now() + 350
    }
  }

  scalePoint(imageX, imageY) {
    return {
      x: Math.max(0, Math.round((Number(imageX) || 0) * (this.screenWidth / 1280))),
      y: Math.max(0, Math.round((Number(imageY) || 0) * (this.screenHeight / 720)))
    }
  }

  async pointerButton(action, button, imageX, imageY) {
    await this.ensureStarted()
    const point = this.scalePoint(imageX, imageY)
    const code = button === 'right' ? 3 : button === 'middle' ? 2 : 1
    await this.xdotool(['mousemove', '--sync', String(point.x), String(point.y)])
    await sleep(60)
    await this.xdotool([action === 'down' ? 'mousedown' : 'mouseup', String(code)])
  }

  async scrollAt(imageX, imageY, direction, amount) {
    const point = this.scalePoint(imageX, imageY)
    await this.xdotool(['mousemove', '--sync', String(point.x), String(point.y)])
    await sleep(40)
    await this.scroll(direction, amount)
  }

  async mouse(action, args = {}) {
    const imageX = Math.max(0, Math.round(Number(args.x) || 0))
    const imageY = Math.max(0, Math.round(Number(args.y) || 0))
    const point = this.scalePoint(imageX, imageY)
    const x = point.x
    const y = point.y
    if (action === 'move') {
      await this.xdotool(['mousemove', '--sync', String(x), String(y)])
    } else if (action === 'click' || action === 'right_click' || action === 'middle_click' || action === 'double_click' || action === 'triple_click') {
      const button = action === 'right_click' ? 3 : action === 'middle_click' ? 2 : 1
      const repeat = action === 'double_click' ? 2 : action === 'triple_click' ? 3 : 1
      await this.xdotool(['mousemove', '--sync', String(x), String(y)])
      await sleep(140)
      await this.xdotool(['click', '--repeat', String(repeat), '--delay', '110', String(button)])
      this.lastClick = { x: imageX, y: imageY, at: now() }
    } else if (action === 'drag') {
      const fromPoint = this.scalePoint(args.startX, args.startY)
      const fromX = fromPoint.x
      const fromY = fromPoint.y
      await this.xdotool(['mousemove', '--sync', String(fromX), String(fromY)])
      await sleep(120)
      await this.xdotool(['mousedown', '1'])
      await sleep(120)
      await this.xdotool(['mousemove', '--sync', String(x), String(y)])
      await sleep(120)
      await this.xdotool(['mouseup', '1'])
      this.lastClick = { x: imageX, y: imageY, at: now() }
    } else {
      throw new Error(`ação de mouse desconhecida: ${action}`)
    }
  }

  async type(text) {
    const value = String(text ?? '')
    if (!value) return
    if (/[^\x00-\x7F]/u.test(value)) {
      const env = this.env()
      const child = spawn('xclip', ['-selection', 'clipboard'], { env, stdio: ['pipe', 'ignore', 'ignore'] })
      child.stdin.end(value)
      await new Promise((resolve) => child.on('close', resolve))
      await this.xdotool(['key', '--clearmodifiers', 'ctrl+v'])
      return
    }
    await this.xdotool(['type', '--clearmodifiers', '--delay', '18', '--', value])
  }

  async key(combo) {
    const text = String(combo ?? '').trim()
    if (!text) return
    const normalized = text
      .replace(/\bcmd\b/giu, 'ctrl')
      .replace(/\bcommand\b/giu, 'ctrl')
      .replace(/\bmeta\b/giu, 'ctrl')
      .replace(/\bwin\b/giu, 'super')
      .replace(/\s*\+\s*/gu, '+')
    await this.xdotool(['key', '--clearmodifiers', normalized])
  }

  async scroll(direction = 'down', amount = 3) {
    const button = direction === 'up' ? 4 : direction === 'left' ? 6 : direction === 'right' ? 7 : 5
    const count = Math.max(1, Math.min(30, Math.round(Number(amount) || 3)))
    await this.xdotool(['click', '--repeat', String(count), '--delay', '40', String(button)])
  }

  async activeWindow() {
    try {
      const result = await this.xdotool(['getactivewindow', 'getwindowname'])
      return result.stdout.toString('utf8').trim() || null
    } catch {
      return null
    }
  }

  async listWindows() {
    try {
      const result = await runProcess('wmctrl', ['-l'], { env: this.env(), timeoutMs: 4000 })
      const lines = result.stdout.toString('utf8').split(/\r?\n/u).filter(Boolean)
      const activeRaw = await this.activeWindow().catch(() => null)
      return lines.map((line) => {
        const parts = line.split(/\s+/u)
        const id = parts[0]
        const desktop = parts[1]
        const host = parts[2]
        const title = parts.slice(3).join(' ')
        return { id, desktop, host, title, active: Boolean(activeRaw && title.includes(activeRaw)) }
      })
    } catch {
      return []
    }
  }

  async focusWindow({ id, title } = {}) {
    if (id) {
      await runProcess('wmctrl', ['-ia', String(id)], { env: this.env(), timeoutMs: 4000 })
      return
    }
    const needle = String(title ?? '').trim()
    if (!needle) throw new Error('informe id ou title da janela')
    const windows = await this.listWindows()
    const match = windows.find((win) => win.title.toLowerCase().includes(needle.toLowerCase()))
    if (!match) throw new Error(`janela não encontrada: ${needle}`)
    await runProcess('wmctrl', ['-ia', match.id], { env: this.env(), timeoutMs: 4000 })
  }

  async openApp({ app, url, args } = {}) {
    await this.ensureStarted()
    this.lastUsedAt = now()
    let command = ''
    let argv = []
    const requested = String(app ?? '').trim()
    if (!requested || /^(browser|chrome|google-chrome)$/iu.test(requested)) {
      command = this.browserCommand || process.env.DSH_BOTS_BROWSER || process.env.CHROME_PATH || 'google-chrome'
      const parsed = parseCommandLine(command)
      command = parsed[0]
      argv = parsed.slice(1)
      argv.push('--no-first-run', '--disable-features=Translate')
      if (url) argv.push(url)
    } else if (requested.includes(' ') && !args) {
      const parsed = parseCommandLine(requested)
      command = parsed[0]
      argv = parsed.slice(1)
    } else {
      command = requested
      argv = Array.isArray(args) ? args.map(String) : []
    }
    if (!command) throw new Error('comando vazio')
    const child = spawn(command, argv, {
      env: this.env(),
      detached: true,
      stdio: 'ignore'
    })
    child.unref()
    await sleep(800)
    return { command, args: argv }
  }

  state() {
    return {
      available: this.started,
      external: this.externalDesktop,
      display: this.display,
      human: this.human,
      holder: this.holder
        ? {
            botId: this.holder.botId,
            since: this.holder.since,
            lastTouch: this.holder.lastTouch,
            label: this.holder.label ?? ''
          }
        : null,
      queue: this.queue.map((entry, index) => ({
        position: index + 1,
        botId: entry.botId,
        enqueuedAt: entry.enqueuedAt,
        label: entry.label ?? ''
      })),
      lastClick: this.lastClick && now() - this.lastClick.at < 2500 ? this.lastClick : null
    }
  }

  broadcastState() {
    this.emit({ type: 'desktop.lock', desktop: this.state() })
  }

  async withLock(botId, { signal, label = '', timeoutMs } = {}) {
    await this.ensureStarted()
    this.lastUsedAt = now()
    if (this.human) {
      throw new Error('o humano assumiu o controle do desktop; tente novamente quando ele devolver o controle')
    }
    if (this.holder?.botId === botId) {
      this.touchLock()
      return this.makeLease(botId)
    }
    if (!this.holder) {
      this.assignLock(botId, label)
      return this.makeLease(botId)
    }
    const entry = {
      botId,
      label,
      enqueuedAt: now(),
      resolve: null,
      reject: null,
      timer: null,
      settled: false
    }
    const wait = new Promise((resolve, reject) => {
      entry.resolve = resolve
      entry.reject = reject
      entry.timer = setTimeout(() => {
        if (entry.settled) return
        entry.settled = true
        const index = this.queue.indexOf(entry)
        if (index >= 0) this.queue.splice(index, 1)
        this.broadcastState()
        reject(new Error('tempo esgotado esperando o computador'))
      }, Math.max(1000, timeoutMs ?? this.lockWaitTimeoutMs))
      entry.timer.unref?.()
    })
    this.queue.push(entry)
    this.broadcastState()
    if (signal) {
      const abort = () => {
        if (entry.settled) return
        entry.settled = true
        clearTimeout(entry.timer)
        const index = this.queue.indexOf(entry)
        if (index >= 0) this.queue.splice(index, 1)
        this.broadcastState()
        entry.reject(signal.reason ?? new Error('aborted'))
      }
      if (signal.aborted) abort()
      else signal.addEventListener('abort', abort, { once: true })
    }
    await wait
    return this.makeLease(botId)
  }

  makeLease(botId) {
    let released = false
    return {
      botId,
      touch: () => this.touchLock(),
      release: () => {
        if (released) return
        released = true
        this.release(botId)
      }
    }
  }

  assignLock(botId, label = '') {
    this.holder = {
      botId,
      since: now(),
      lastTouch: now(),
      label
    }
    this.broadcastState()
  }

  touchLock() {
    if (this.holder) this.holder.lastTouch = now()
  }

  release(botId) {
    if (!this.holder || this.holder.botId !== botId) return
    this.holder = null
    this.broadcastState()
    this.assignNext()
  }

  assignNext() {
    if (this.holder || this.human || this.queue.length === 0) return
    const entry = this.queue.shift()
    if (!entry || entry.settled) return
    entry.settled = true
    clearTimeout(entry.timer)
    this.assignLock(entry.botId, entry.label)
    entry.resolve()
  }

  forceRelease(reason = 'liberação forçada') {
    const previous = this.holder
    this.holder = null
    this.broadcastState()
    this.emit({ type: 'desktop.released', botId: previous?.botId ?? null, reason })
    this.assignNext()
  }

  releaseAll() {
    for (const entry of this.queue.splice(0)) {
      if (entry.settled) continue
      entry.settled = true
      clearTimeout(entry.timer)
      entry.reject(new Error('desktop liberado'))
    }
    this.holder = null
    this.broadcastState()
  }

  takeover() {
    this.human = true
    this.releaseAll()
    this.emit({ type: 'desktop.human', human: true })
    this.broadcastState()
  }

  giveBack() {
    this.human = false
    this.emit({ type: 'desktop.human', human: false })
    this.broadcastState()
    this.assignNext()
  }

  async stop() {
    this.human = false
    this.releaseAll()
    try { this.monitorProcess?.kill('SIGTERM') } catch {}
    if (this.idleStopTimer) {
      clearInterval(this.idleStopTimer)
      this.idleStopTimer = null
    }
    if (this.pointerTimer) {
      clearInterval(this.pointerTimer)
      this.pointerTimer = null
    }
    try { this.sessionProcess?.kill('SIGTERM') } catch {}
    try { this.vncProcess?.kill('SIGTERM') } catch {}
    if (this.watchdog) {
      clearInterval(this.watchdog)
      this.watchdog = null
    }
    await sleep(250)
    this.started = false
    this.display = null
    this.displayNumber = null
    this.lastUsedAt = 0
  }
}
