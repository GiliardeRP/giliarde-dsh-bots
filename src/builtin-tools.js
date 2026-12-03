import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { truncate } from './util.js'
import { chatKeyForBot, defaultMessage } from './store.js'
import { atomicWriteFile, withFileLock, withFileLocks } from './file-locks.js'

function run(command, args, options = {}) {
  return new Promise((resolve) => {
    let child
    try {
      child = spawn(command, args, {
        cwd: options.cwd,
        env: { ...process.env, ...(options.env ?? {}) },
        stdio: ['ignore', 'pipe', 'pipe']
      })
    } catch (error) {
      resolve({ code: -1, stdout: '', stderr: String(error) })
      return
    }
    const out = []
    const err = []
    let bytes = 0
    const cap = options.maxBytes ?? 300000
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      child.kill('SIGKILL')
      resolve({ code: -1, stdout: Buffer.concat(out).toString('utf8'), stderr: `timeout após ${options.timeoutMs ?? 120000}ms` })
    }, options.timeoutMs ?? 120000)
    timer.unref?.()
    const signal = options.signal
    const abort = () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      child.kill('SIGKILL')
      resolve({ code: -1, stdout: Buffer.concat(out).toString('utf8'), stderr: 'cancelado' })
    }
    if (signal) {
      if (signal.aborted) return abort()
      signal.addEventListener('abort', abort, { once: true })
    }
    child.stdout.on('data', (chunk) => {
      bytes += chunk.length
      if (bytes > cap) {
        child.kill('SIGKILL')
        return
      }
      out.push(chunk)
    })
    child.stderr.on('data', (chunk) => {
      if (bytes < cap) {
        bytes += chunk.length
        err.push(chunk)
      }
    })
    child.on('error', (error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve({ code: -1, stdout: Buffer.concat(out).toString('utf8'), stderr: String(error) })
    })
    child.on('close', (code) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve({ code: code ?? -1, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8') })
    })
  })
}

function textOutput() {
  return {
    schema: { type: 'object', additionalProperties: true },
    render(_args, value) {
      return [{ type: 'text', text: String(value?.text ?? '') }]
    }
  }
}

function obj(properties = {}, required = []) {
  return { type: 'object', properties, required, additionalProperties: false }
}

function resolvePath(bot, cwd, input) {
  const raw = String(input ?? '.').trim() || '.'
  const base = bot?.workspace ?? cwd
  return path.isAbsolute(raw) ? path.normalize(raw) : path.resolve(base, raw)
}

function digest(buffer) {
  return createHash('sha1').update(buffer).digest('hex').slice(0, 12)
}
function tailLines(value, count = 20) {
  const lines = String(value ?? '').replace(/\r/g, '').trimEnd().split('\n')
  return lines.slice(-count).join('\n')
}
async function snapshotTree(root, limit = 5000) {
  const map = new Map()
  async function walk(dir) {
    let entries
    try { entries = await fs.readdir(dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      if (map.size >= limit) return
      if (entry.name.startsWith('.tmp-') || entry.name === '__pycache__') continue
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) await walk(full)
      else if (entry.isFile()) {
        try {
          const stat = await fs.stat(full)
          map.set(path.relative(root, full), { size: stat.size, mtimeMs: stat.mtimeMs })
        } catch {}
      }
    }
  }
  await walk(root)
  return map
}
async function syntaxCheck(fileExt, file) {
  if (['.js', '.mjs', '.cjs'].includes(fileExt)) {
    const result = await run('node', ['--check', file], { timeoutMs: 15000, cwd: path.dirname(file) })
    return result.code === 0 ? null : tailLines(result.stderr || result.stdout, 8)
  }
  if (fileExt === '.py') {
    const result = await run('python3', ['-c', 'import sys;compile(open(sys.argv[1], encoding="utf-8").read(), sys.argv[1], "exec")', file], { timeoutMs: 15000, cwd: path.dirname(file) })
    return result.code === 0 ? null : tailLines(result.stderr || result.stdout, 8)
  }
  if (fileExt === '.json') {
    try { JSON.parse(await fs.readFile(file, 'utf8')); return null } catch (error) { return String(error.message) }
  }
  return null
}

export function createBuiltinTools({ ctx, bot, workspace, runner, store, config }) {
  const tools = []

  tools.push({
    name: 'bash',
    description: 'Run a bash command on this Ubuntu server. Each call is a fresh shell. Use workdir for a subdirectory of the bot workspace. Long output is truncated.',
    parameters: obj({
      command: { type: 'string', description: 'Command to run with bash -lc.' },
      workdir: { type: 'string', description: 'Optional working directory relative to the bot workspace.' },
      timeoutMs: { type: 'number', description: 'Optional timeout in milliseconds (default 120000).' }
    }, ['command']),
    output: textOutput(),
    async execute(args, exec) {
      const command = String(args.command ?? '')
      if (!command.trim()) return { text: 'comando vazio' }
      const cwd = resolvePath(bot, workspace, args.workdir ?? '.')
      const result = await run('/bin/bash', ['-lc', command], {
        cwd,
        signal: exec.signal,
        timeoutMs: Math.min(600000, Math.max(1000, Number(args.timeoutMs) || Number(config?.toolTimeoutMs) || 120000)),
        maxBytes: 400000
      })
      let text = `exit=${result.code}\n--- stdout (últimas 20 linhas) ---\n${tailLines(result.stdout, 20)}\n--- stderr (últimas 20 linhas) ---\n${tailLines(result.stderr, 20)}`
      if (/sudo.*(?:password|senha)|(?:a |is a )?password is required|no tty present|terminal is required/iu.test(result.stderr)) {
        text += '\n\nAÇÃO NECESSÁRIA: o comando pediu senha de sudo. Avise o usuário e peça para abrir o botão de permissões (escudo) ao lado do @, selecionar Root e informar a senha sudo.'
      } else if (/permission denied|authentication failed|not logged in|login required|access denied/iu.test(result.stderr)) {
        text += '\n\nAÇÃO NECESSÁRIA: a máquina negou acesso. Avise o usuário, explique qual credencial/login é necessário e não invente a senha.'
      }
      return { text, exitCode: result.code }
    }
  })

  tools.push({
    name: 'read',
    description: 'Read a UTF-8 text file from the bot workspace or an absolute path.',
    parameters: obj({
      path: { type: 'string' },
      offset: { type: 'number' },
      limit: { type: 'number' }
    }, ['path']),
    output: textOutput(),
    async execute(args, exec) {
      const file = resolvePath(bot, workspace, args.path)
      const raw = await fs.readFile(file, 'utf8')
      const lines = raw.split('\n')
      const offset = Math.max(1, Number(args.offset) || 1)
      const limit = Math.min(2000, Math.max(1, Number(args.limit) || 400))
      const selected = lines.slice(offset - 1, offset - 1 + limit).join('\n')
      return { text: `Arquivo: ${file}\n${selected}` }
    }
  })

  tools.push({
    name: 'read_many',
    description: 'Lê vários arquivos de texto em UMA chamada, com cabeçalho por arquivo, offset/limit por arquivo e teto total. Prefira esta ferramenta a várias chamadas de read.',
    parameters: obj({
      paths: { type: 'array', items: { type: 'string' } },
      offset: { type: 'number' },
      limit: { type: 'number' },
      maxChars: { type: 'number' }
    }, ['paths']),
    output: textOutput(),
    async execute(args) {
      const paths = Array.isArray(args.paths) ? args.paths.slice(0, 20) : []
      if (paths.length === 0) throw new Error('informe paths')
      const offset = Math.max(1, Number(args.offset) || 1)
      const limit = Math.min(2000, Math.max(1, Number(args.limit) || 400))
      const maxChars = Math.max(1000, Math.min(200000, Number(args.maxChars) || 80000))
      const parts = []
      let used = 0
      for (const rawPath of paths) {
        const file = resolvePath(bot, workspace, String(rawPath))
        const header = `\n===== ${rawPath} (${file}) =====\n`
        if (used + header.length >= maxChars) { parts.push(`\n===== ${rawPath} =====\n(omitido: teto de ${maxChars} caracteres)`); break }
        try {
          const raw = await fs.readFile(file, 'utf8')
          const lines = raw.split('\n')
          const selected = lines.slice(offset - 1, offset - 1 + limit).join('\n')
          const body = selected.length > maxChars - used - header.length ? selected.slice(0, maxChars - used - header.length) : selected
          parts.push(header + body)
          used += header.length + body.length
        } catch (error) {
          parts.push(`${header}(erro: ${error instanceof Error ? error.message : String(error)})`)
        }
      }
      return { text: parts.join('\n') }
    }
  })

  tools.push({
    name: 'write',
    description: 'Write (create or overwrite) a UTF-8 text file in the bot workspace or an absolute path. Creates parent directories.',
    parameters: obj({
      path: { type: 'string' },
      content: { type: 'string' }
    }, ['path', 'content']),
    output: textOutput(),
    async execute(args, exec) {
      const file = resolvePath(bot, workspace, args.path)
      const content = String(args.content ?? '')
      await withFileLock(file, () => atomicWriteFile(file, content), { timeoutMs: Number(config?.fileLockTimeoutMs) || 120000 })
      return { text: `Escrito: ${path.relative(workspace, file) || file}\nbytes: ${Buffer.byteLength(content)}\nsha1: ${digest(Buffer.from(content))}` }
    }
  })

  tools.push({
    name: 'edit',
    description: 'Edição ancorada: troca um trecho exato e único. Use path, ancora (ou oldText) e substituicao (ou newText). Retorna só diffstat/hash, nunca o conteúdo inteiro. Falha se a âncora não for única.',
    parameters: obj({
      path: { type: 'string' },
      ancora: { type: 'string' },
      substituicao: { type: 'string' },
      oldText: { type: 'string' },
      newText: { type: 'string' }
    }, ['path']),
    output: textOutput(),
    async execute(args, exec) {
      const file = resolvePath(bot, workspace, args.path ?? args.arquivo)
      return withFileLock(file, async () => {
        const raw = await fs.readFile(file, 'utf8')
        const oldText = String(args.ancora ?? args.oldText ?? '')
        if (!oldText) throw new Error('âncora vazia')
        const index = raw.indexOf(oldText)
        if (index < 0) throw new Error('âncora não encontrada no arquivo')
        if (raw.indexOf(oldText, index + oldText.length) >= 0) throw new Error('âncora aparece mais de uma vez; seja mais específico')
        const replacement = String(args.substituicao ?? args.newText ?? '')
        const next = raw.slice(0, index) + replacement + raw.slice(index + oldText.length)
        const oldLines = raw.split('\n').length
        const newLines = next.split('\n').length
        await atomicWriteFile(file, next)
        return { text: `Editado: ${path.relative(workspace, file) || file}\nlinhas: ${oldLines} -> ${newLines}\nbytes: ${Buffer.byteLength(raw)} -> ${Buffer.byteLength(next)}\nsha1: ${digest(Buffer.from(next))}` }
      }, { timeoutMs: Number(config?.fileLockTimeoutMs) || 120000 })
    }
  })

  tools.push({
    name: 'glob',
    description: 'List files matching a glob pattern (ripgrep syntax) inside the bot workspace.',
    parameters: obj({
      pattern: { type: 'string' },
      path: { type: 'string' }
    }, ['pattern']),
    output: textOutput(),
    async execute(args, exec) {
      const cwd = resolvePath(bot, workspace, args.path ?? '.')
      const result = await run('rg', ['--files', '-g', String(args.pattern ?? '*')], { cwd, signal: exec.signal, timeoutMs: 30000 })
      return { text: result.stdout.trim() || `(nenhum arquivo para ${args.pattern})` }
    }
  })

  tools.push({
    name: 'grep',
    description: 'Search text with ripgrep inside the bot workspace (or an absolute path). Returns matching lines with numbers.',
    parameters: obj({
      pattern: { type: 'string' },
      path: { type: 'string' },
      glob: { type: 'string' }
    }, ['pattern']),
    output: textOutput(),
    async execute(args, exec) {
      const cwd = resolvePath(bot, workspace, args.path ?? '.')
      const argv = ['-n', '--no-heading', '-S']
      if (args.glob) argv.push('-g', String(args.glob))
      argv.push(String(args.pattern ?? ''))
      const result = await run('rg', argv, { cwd, signal: exec.signal, timeoutMs: 60000 })
      return { text: truncate(result.stdout.trim() || '(sem correspondências)', 30000) }
    }
  })

  tools.push({
    name: 'web_search',
    description: 'Search the web and return titles, URLs and snippets. Use it for current facts; cite the URLs.',
    parameters: obj({
      query: { type: 'string' },
      maxResults: { type: 'number' }
    }, ['query']),
    output: textOutput(),
    async execute(args, exec) {
      const web = ctx.get('web')
      if (!web) throw new Error('serviço web não disponível')
      const result = await web.search({ query: String(args.query ?? ''), maxResults: Math.min(10, Math.max(1, Number(args.maxResults) || 6)) }, exec.signal)
      const lines = []
      if (result.content) lines.push(result.content, '')
      for (const source of result.sources ?? []) {
        lines.push(`- ${source.title ?? source.url}\n  ${source.url}${source.snippet ? `\n  ${source.snippet}` : ''}`)
      }
      return { text: lines.join('\n') || '(sem resultados)' }
    }
  })

  tools.push({
    name: 'web_fetch',
    description: 'Fetch one HTTP(S) URL and return its text/html content.',
    parameters: obj({ url: { type: 'string' } }, ['url']),
    output: textOutput(),
    async execute(args, exec) {
      const web = ctx.get('web')
      if (!web) throw new Error('serviço web não disponível')
      const result = await web.fetch({ url: String(args.url ?? '') }, exec.signal)
      const content = result.body?.content ?? ''
      return { text: `HTTP ${result.statusCode} ${result.url}${result.truncated ? ' (truncado)' : ''}\n\n${truncate(content, 30000)}` }
    }
  })

  tools.push({
    name: 'list_bots',
    description: 'List the other bots in DSH: id, name, description, status and whether they can manage bots.',
    parameters: obj({}),
    output: textOutput(),
    async execute() {
      const bots = store.listBots().filter((item) => item.id !== bot.id)
      const text = bots.length === 0
        ? 'Nenhum outro bot cadastrado.'
        : bots.map((item) => `- ${item.name} (id ${item.id}) · ${item.status?.status ?? (item.paused ? 'pausado' : 'ocioso')} · ${item.description || 'sem descrição'}${item.canManage ? ' · gestor' : ''}`).join('\n')
      return { text }
    }
  })

  tools.push({
    name: 'status_update',
    description: 'Atualiza a linha de status viva da UI com o que você está fazendo AGORA. 2 a 6 palavras, gerúndio, específico e no mesmo idioma do usuário. Não aparece como mensagem no chat. Use antes de cada etapa relevante. Envie texto vazio para limpar.',
    parameters: obj({ text: { type: 'string' } }, ['text']),
    output: textOutput(),
    async execute(args, exec) {
      const text = String(args.text ?? '').trim().slice(0, 80)
      if (!exec.turnId) return { text: 'sem turno ativo para atualizar status' }
      runner.setToolStatus(exec.turnId, text || null)
      return { text: text ? `status: ${text}` : 'status limpo' }
    }
  })

  tools.push({
    name: 'chat_reply',
    description: 'Envia uma mensagem ao humano no chat imediatamente, sem encerrar a tarefa em andamento. Use para o ack inicial, responder perguntas durante o trabalho, confirmar mudança de rumo e avisar o resultado final. Seja curto e natural; não despeje raciocínio.',
    parameters: obj({ text: { type: 'string' } }, ['text']),
    output: textOutput(),
    async execute(args, exec) {
      const text = String(args.text ?? '').trim().slice(0, 4000)
      if (!text) throw new Error('texto vazio')
      const chatKey = exec.chatKey || chatKeyForBot(bot.id)
      const message = store.addMessage(defaultMessage({
        chatKey,
        groupId: exec.groupId ?? null,
        botId: bot.id,
        author: { type: 'bot', id: bot.id, name: bot.name },
        text,
        meta: { turnId: exec.turnId ?? null, midTaskReply: true }
      }))
      runner.emit({ type: 'message', message })
      return { text: 'Mensagem enviada no chat; a tarefa continua.' }
    }
  })

  tools.push({
    name: 'run_script',
    description: 'Executa um script bash/python para gerar ou editar vários arquivos em UMA chamada. Use para scaffolding e mudanças repetitivas. Retorna exit code, últimas 20 linhas e arquivos alterados; nunca ecoa o conteúdo.',
    parameters: obj({ script: { type: 'string' }, language: { type: 'string', enum: ['bash', 'python'] }, cwd: { type: 'string' }, timeoutMs: { type: 'number' } }, ['script']),
    output: textOutput(),
    async execute(args, exec) {
      const script = String(args.script ?? '')
      if (!script.trim()) throw new Error('script vazio')
      const language = args.language === 'python' ? 'python' : 'bash'
      const cwd = resolvePath(bot, workspace, args.cwd ?? '.')
      const before = await snapshotTree(workspace)
      const temp = await fs.mkdtemp(path.join(workspace, '.tmp-script-'))
      const file = path.join(temp, language === 'python' ? 'script.py' : 'script.sh')
      await fs.writeFile(file, script, { mode: 0o700 })
      let result
      try {
        result = language === 'python'
          ? await run('python3', [file], { cwd, signal: exec.signal, timeoutMs: Math.min(600000, Math.max(1000, Number(args.timeoutMs) || 120000)) })
          : await run('/bin/bash', [file], { cwd, signal: exec.signal, timeoutMs: Math.min(600000, Math.max(1000, Number(args.timeoutMs) || 120000)) })
      } finally {
        await fs.rm(temp, { recursive: true, force: true }).catch(() => {})
      }
      const after = await snapshotTree(workspace)
      const changed = []
      for (const [name, stat] of after) {
        const old = before.get(name)
        if (!old || old.size !== stat.size || old.mtimeMs !== stat.mtimeMs) changed.push({ path: name, bytes: stat.size, created: !old })
      }
      for (const name of before.keys()) if (!after.has(name)) changed.push({ path: name, bytes: 0, deleted: true })
      return { text: [`exit=${result.code}`, `arquivos: ${changed.length}`, ...changed.slice(0, 30).map((item) => `${item.deleted ? '-' : item.created ? '+' : '~'} ${item.path} (${item.bytes} B)`), `--- stdout (últimas 20) ---`, tailLines(result.stdout, 20), `--- stderr (últimas 20) ---`, tailLines(result.stderr, 20)].join('\n') }
    }
  })

  tools.push({
    name: 'write_many',
    description: 'Grava vários arquivos em UMA chamada, com lock por arquivo, rename atômico e validação por arquivo (.js/.mjs/.cjs, .py, .json). Use quando o conteúdo é realmente novo e único; falha parcial é reportada arquivo por arquivo. Não ecoa conteúdo.',
    parameters: obj({ files: { type: 'object', additionalProperties: { type: 'string' } } }, ['files']),
    output: textOutput(),
    async execute(args, exec) {
      const entries = Object.entries(args.files ?? {})
      if (entries.length === 0) throw new Error('nenhum arquivo')
      if (entries.length > 100) throw new Error('máximo de 100 arquivos por chamada')
      const targets = entries.map(([rawPath]) => resolvePath(bot, workspace, rawPath))
      return withFileLocks(targets, async () => {
        const prepared = []
        const errors = []
        for (const [rawPath, rawContent] of entries) {
          const target = resolvePath(bot, workspace, rawPath)
          const content = String(rawContent ?? '')
          if (Buffer.byteLength(content) > 2 * 1024 * 1024) { errors.push(`${rawPath}: maior que 2 MB`); continue }
          const parent = path.dirname(target)
          await fs.mkdir(parent, { recursive: true })
          const temp = `${target}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`
          await fs.writeFile(temp, content, 'utf8')
          const syntax = await syntaxCheck(path.extname(target).toLowerCase(), temp)
          if (syntax) { errors.push(`${rawPath}: ${syntax}`); await fs.rm(temp, { force: true }).catch(() => {}); continue }
          prepared.push({ target, temp, content, name: rawPath })
        }
        if (errors.length > 0) {
          for (const item of prepared) await fs.rm(item.temp, { force: true }).catch(() => {})
          return { text: `Falha de validação; nada foi gravado.\n${errors.join('\n')}` }
        }
        const done = []
        for (const item of prepared) {
          await fs.rename(item.temp, item.target)
          done.push(`${item.name} (${Buffer.byteLength(item.content)} B, sha1 ${digest(Buffer.from(item.content))})`)
        }
        return { text: `Gravados ${done.length} arquivo(s) atomicamente:\n${done.join('\n')}` }
      }, { timeoutMs: Number(config?.fileLockTimeoutMs) || 120000 })
    }
  })

  tools.push({
    name: 'send_file',
    description: 'Attach a local file (video, image, PDF, text, etc.) directly in the current chat so the human can open or download it. Use this instead of only pasting a path or URL.',
    parameters: obj({ path: { type: 'string' }, name: { type: 'string' }, caption: { type: 'string' } }, ['path']),
    output: textOutput(),
    async execute(args, exec) {
      const file = resolvePath(bot, workspace, String(args.path ?? ''))
      const stat = await fs.stat(file)
      if (!stat.isFile()) throw new Error('não é um arquivo')
      if (stat.size > 200 * 1024 * 1024) throw new Error('arquivo maior que 200 MB')
      const name = String(args.name ?? path.basename(file)).slice(0, 200)
      const ext = path.extname(name).toLowerCase()
      const mime = ({
        '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime',
        '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
        '.pdf': 'application/pdf', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg',
        '.txt': 'text/plain', '.md': 'text/markdown', '.json': 'application/json', '.csv': 'text/csv'
      })[ext] ?? 'application/octet-stream'
      const upload = await store.saveUpload(await fs.readFile(file), name, mime)
      const attachment = store.publicUpload(upload)
      const chatKey = exec.chatKey || chatKeyForBot(bot.id)
      const message = store.addMessage(defaultMessage({
        chatKey,
        groupId: exec.groupId ?? null,
        botId: bot.id,
        author: { type: 'bot', id: bot.id, name: bot.name },
        text: String(args.caption ?? `Arquivo: ${name}`),
        attachments: [attachment],
        meta: { turnId: exec.turnId ?? null, fileAttachment: true }
      }))
      runner.emit({ type: 'message', message })
      return { text: `Arquivo anexado no chat: ${name} (${Math.max(1, Math.round(stat.size / 1024))} KB).` }
    }
  })

  tools.push({
    name: 'send_bot_message',
    description: 'Send a direct message to another bot outside groups. Set wait=true to wait for the reply and receive it in this tool result; otherwise the message is queued and the reply appears in the bot network.',
    parameters: obj({
      to: { type: 'string', description: 'Bot name or id.' },
      text: { type: 'string' },
      wait: { type: 'boolean' }
    }, ['to', 'text']),
    output: textOutput(),
    async execute(args, exec) {
      const resolved = runner.resolveBot(args.to)
      const target = resolved.agent
      if (!target) {
        const valid = (resolved.validos ?? []).map((item) => ({ id: item.id, nome: item.nome, slug: item.slug }))
        throw new Error(`${resolved.error ?? 'destino inválido'}: "${args.to}". Válidos: ${JSON.stringify(valid)}`)
      }
      if (target.id === bot.id) throw new Error('não envie mensagem para você mesmo')
      const text = String(args.text ?? '').slice(0, 8000)
      if (!text.trim()) throw new Error('mensagem vazia')
      const reply = await runner.sendInterbot(bot, target, text, {
        wait: args.wait === true,
        signal: exec.signal,
        parentTurnId: exec.turnId ?? null
      })
      if (typeof reply === 'string' && reply) return { text: `Resposta de ${target.name}:\n${reply}` }
      if (reply?.jobId) return { text: `Mensagem enviada para ${target.name}. jobId=${reply.jobId}. Use get_bot_job ou wait_bot_job para acompanhar sem polling.` }
      return { text: `Mensagem enviada para ${target.name}.` }
    }
  })

  tools.push({
    name: 'get_bot_job',
    description: 'Consult the durable status of a job created by send_bot_message with wait=false. Returns queued/running/completed/failed/cancelled and the result when available.',
    parameters: obj({ jobId: { type: 'string' } }, ['jobId']),
    output: textOutput(),
    async execute(args) {
      const job = runner.getJob(String(args.jobId ?? ''))
      if (!job) throw new Error(`job não encontrado: ${args.jobId}`)
      return { text: `job=${job.id}\nstatus=${job.status}\nfrom=${job.fromName}\nto=${job.toName}\nresult=${job.result ?? ''}\nerror=${job.error ?? ''}` }
    }
  })

  tools.push({
    name: 'wait_bot_job',
    description: 'Wait for a send_bot_message job to finish, with a deadline, and return its result. Prefer this over sleep/polling.',
    parameters: obj({ jobId: { type: 'string' }, timeoutMs: { type: 'number' } }, ['jobId']),
    output: textOutput(),
    async execute(args, exec) {
      const job = await runner.waitJob(String(args.jobId ?? ''), {
        timeoutMs: Math.min(600000, Math.max(1000, Number(args.timeoutMs) || Number(config?.toolTimeoutMs) || 120000)),
        signal: exec.signal
      })
      if (!job) throw new Error('job desapareceu')
      if (job.status !== 'completed') throw new Error(`job ${job.id} terminou como ${job.status}: ${job.error ?? ''}`)
      return { text: `job=${job.id}\nstatus=completed\nresult=${job.result ?? ''}` }
    }
  })

  tools.push({
    name: 'create_bot',
    description: 'Create a new bot. Only a bot with canManage=true (gestor) can use this. Returns the new bot id/name.',
    parameters: obj({
      name: { type: 'string' },
      description: { type: 'string' },
      personality: { type: 'string' },
      computer_use: { type: 'boolean' }
    }, ['name']),
    output: textOutput(),
    async execute(args) {
      if (!bot.canManage) throw new Error('este bot não é gestor; ative "Pode gerenciar outros bots" na configuração dele')
      const created = runner.createManagedBot(bot, {
        name: args.name,
        description: args.description,
        personality: args.personality,
        computerUse: args.computer_use === true
      })
      return { text: `Bot criado: ${created.name} (id ${created.id}). Use send_bot_message para falar com ele.` }
    }
  })

  const replaySafe = new Set(['read', 'read_many', 'glob', 'grep', 'web_search', 'web_fetch', 'list_bots', 'get_bot_job', 'wait_bot_job', 'computer_screenshot', 'computer_windows'])
  const levelByTool = { read_many: 0, run_script: 0, edit: 1, write_many: 2, write: 3 }
  for (const tool of tools) {
    tool.replaySafe = replaySafe.has(tool.name)
    tool.uiSilent = ['status_update', 'chat_reply'].includes(tool.name)
    tool.level = levelByTool[tool.name] ?? null
  }
  return tools
}
