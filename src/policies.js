import { now, redact, safeJson, uid } from './util.js'

const SENSITIVE_PATH = /(^|\/)(\.ssh|\.gnupg|\.aws|\.config\/gcloud|\.dsh|\.openclaw|credentials|secrets?|\.env)(\/|$)/iu
const SYSTEM_PATH = /^\/(etc|usr|boot|var\/lib|lib|bin|sbin|opt|root)(\/|$)/u
const SYSTEM_COMMAND = /\b(sudo|su|doas|mkfs|fdisk|parted|dd\s+if=|shutdown|reboot|poweroff|halt|systemctl|service\s+\w+\s+(stop|disable|mask)|apt(-get)?\s+(install|remove|purge|upgrade|dist-upgrade)|dpkg\s+--(purge|remove)|useradd|userdel|usermod|passwd|visudo|chown\s+root|chmod\s+777|iptables|ufw|mount|umount|crontab)\b/iu
const DESTRUCTIVE = /\b(rm\s+(-[a-z]*[rf][a-z]*\s+)+|find\s+.*-delete|truncate\s+-s\s*0|shred\s+)\b/iu
const OUTBOUND = /\b(sendmail|mailx?|mutt|msmtp|swaks|curl\s+.*(-X\s*(POST|PUT|PATCH)|--data|--form)|wget\s+.*--post|ssh\s+|scp\s+|rsync\s+.*@|gh\s+api\s+.*-X\s*(POST|PATCH|DELETE)|gh\s+(pr|issue|release)\s+(create|comment|edit|close)|git\s+push|npm\s+publish|twurl|tweet|telegram|whatsapp)\b/iu
const PACKAGE_COMMAND = /\b(pip3?\s+install|npm\s+(i|install)|pnpm\s+(add|install)|yarn\s+add|cargo\s+install|gem\s+install|go\s+install)\b/iu

export function classifyToolCall(name, args) {
  if (!name) return null
  const text = safeJson(args ?? {})
  if (name === 'bash') {
    const command = String(args?.command ?? args?.cmd ?? '')
    if (SYSTEM_COMMAND.test(command)) return 'system_config'
    if (DESTRUCTIVE.test(command)) return 'rm_force'
    if (OUTBOUND.test(command)) return 'outbound_message'
    if (PACKAGE_COMMAND.test(command)) return 'package_install'
    return null
  }
  if (name === 'write_file' || name === 'edit' || name === 'str_replace_editor' || name === 'edit_file') {
    const filePath = String(args?.file_path ?? args?.path ?? args?.filePath ?? '')
    if (SYSTEM_PATH.test(filePath) || SENSITIVE_PATH.test(filePath)) return 'system_config'
    return null
  }
  if (name === 'delete_file' || name === 'remove_file' || name === 'fs_delete') {
    return 'rm_force'
  }
  if (name === 'computer_open_app') {
    const app = String(args?.app ?? '')
    const url = String(args?.url ?? '')
    if (/^(mailto:|https?:\/\/(mail|outlook|gmail)\.)/iu.test(`${app} ${url}`)) return 'outbound_message'
    return null
  }
  if (name === 'web_fetch' || name === 'web_search') return null
  if (name === 'terminal_send' || name === 'terminal') {
    if (SYSTEM_COMMAND.test(text) || OUTBOUND.test(text)) return 'system_config'
    if (DESTRUCTIVE.test(text)) return 'rm_force'
  }
  return null
}

export class ConfirmationQueue {
  constructor({ emit, store, durable, logger, timeoutMs }) {
    this.emit = emit
    this.store = store
    this.durable = durable
    this.logger = logger
    this.timeoutMs = Math.max(1000, Number(timeoutMs) || 300000)
    this.pending = new Map()
  }

  list() {
    return [...this.pending.values()].map(({ resolve, ...entry }) => entry)
  }

  async request({ bot, groupId = null, tool, args, reason, signal, turnId = null, timeoutMs = this.timeoutMs }) {
    if (!this.store.settings().requireConfirmation) return true
    const id = uid('ask')
    const turn = turnId ? this.durable?.getTurn(turnId) : null
    const effectiveTimeout = Math.max(1000, Number(timeoutMs) || 300000, turn?.deadlineAt ? Number(turn.deadlineAt) - now() + 60000 : 0)
    const entry = {
      id,
      botId: bot?.id ?? null,
      botName: bot?.name ?? 'Bot',
      groupId,
      tool,
      args: redact(args),
      reason,
      risk: reason,
      createdAt: now(),
      resolve: null
    }
    const promise = new Promise((resolve) => {
      entry.resolve = resolve
      this.pending.set(id, entry)
    })
    this.durable?.createApproval({ id, botId: entry.botId, groupId, tool, args: entry.args, reason, turnId, timeoutMs: effectiveTimeout })
    this.store.addAudit({
      kind: 'approval',
      turnId,
      botId: entry.botId,
      groupId,
      tool,
      args: entry.args,
      risk: reason,
      approvalId: id,
      result: 'pending'
    })
    this.emit({ type: 'approval.requested', approval: this.publicEntry(entry) })
    const timer = setTimeout(() => this.resolve(id, false, 'timeout'), effectiveTimeout)
    timer.unref?.()
    if (signal) {
      const abort = () => this.resolve(id, false, 'aborted')
      if (signal.aborted) abort()
      else signal.addEventListener('abort', abort, { once: true })
    }
    const approved = await promise
    clearTimeout(timer)
    return approved
  }

  publicEntry(entry) {
    const { resolve, ...rest } = entry
    return rest
  }

  resolve(id, approved, note = '') {
    const entry = this.pending.get(id)
    if (!entry) return false
    this.pending.delete(id)
    this.durable?.updateApproval(id, { status: approved ? 'approved' : 'denied', result: approved ? 'approved' : `denied${note ? `:${note}` : ''}`, resolvedAt: now() })
    this.store.addAudit({
      kind: 'approval-result',
      turnId: entry.turnId,
      botId: entry.botId,
      groupId: entry.groupId,
      tool: entry.tool,
      args: entry.args,
      risk: entry.reason,
      approvalId: id,
      result: approved ? 'approved' : `denied${note ? `:${note}` : ''}`
    })
    this.emit({ type: 'approval.resolved', id, approved })
    entry.resolve(Boolean(approved))
    return true
  }

  denyAll(reason = 'kill switch') {
    for (const id of [...this.pending.keys()]) this.resolve(id, false, reason)
  }
}
