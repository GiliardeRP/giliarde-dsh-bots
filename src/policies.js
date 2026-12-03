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
    return [...this.pending.values()].map((entry) => this.publicEntry(entry))
  }

  publicEntry(entry) {
    const { resolve, waiters, timer, ...rest } = entry
    return rest
  }

  _find(turnId, toolCallId) {
    if (!toolCallId) return null
    for (const entry of this.pending.values()) {
      if (entry.turnId === turnId && entry.toolCallId === toolCallId) return entry
    }
    return null
  }

  _durableForCall(turnId, toolCallId) {
    if (!toolCallId) return null
    return this.durable?.listApprovals({ limit: 1000 })
      ?.find((approval) => approval.turnId === turnId && approval.toolCallId === toolCallId) ?? null
  }

  _hydrate(approval, { restored = true } = {}) {
    if (this.pending.has(approval.id)) return this.pending.get(approval.id)
    const entry = {
      id: approval.id,
      botId: approval.botId,
      botName: this.store.getBot(approval.botId)?.name ?? 'Bot',
      groupId: approval.groupId,
      tool: approval.tool,
      args: approval.args ?? {},
      reason: approval.reason,
      risk: approval.reason,
      turnId: approval.turnId,
      toolCallId: approval.toolCallId,
      threadId: approval.threadId ?? null,
      parentTurnId: approval.parentTurnId ?? null,
      delegatedScope: approval.delegatedScope ?? 'call',
      createdAt: approval.createdAt,
      expiresAt: approval.expiresAt,
      restored,
      status: approval.status,
      resolve: null,
      waiters: [],
      timer: null
    }
    this.pending.set(entry.id, entry)
    this._schedule(entry)
    return entry
  }

  restore() {
    let count = 0
    for (const approval of this.durable?.listApprovals({ status: 'pending', limit: 1000 }) ?? []) {
      if (approval.expiresAt && approval.expiresAt <= now()) {
        this.durable.updateApproval(approval.id, { status: 'denied', result: 'denied:timeout-apos-reinicio', resolvedAt: now() })
        continue
      }
      this._hydrate(approval)
      this.durable?.appendEvent({ type: 'approval.restored', turnId: approval.turnId, approvalId: approval.id, data: { toolCallId: approval.toolCallId } })
      count += 1
    }
    return count
  }

  _schedule(entry) {
    if (entry.timer) return
    const remaining = entry.expiresAt ? Math.max(1000, Number(entry.expiresAt) - now()) : this.timeoutMs
    entry.timer = setTimeout(() => this.resolve(entry.id, false, 'timeout'), remaining)
    entry.timer.unref?.()
  }

  _wait(entry, signal) {
    return new Promise((resolve) => {
      entry.waiters.push(resolve)
      this._schedule(entry)
      if (signal) {
        const abort = () => this.resolve(entry.id, false, 'aborted')
        if (signal.aborted) abort()
        else signal.addEventListener('abort', abort, { once: true })
      }
    })
  }

  async request({ bot, groupId = null, tool, args, reason, signal, turnId = null, toolCallId = null, threadId = null, parentTurnId = null, timeoutMs = this.timeoutMs }) {
    if (!this.store.settings().requireConfirmation) return true
    // Idempotência da aprovação: a mesma chamada de ferramenta no mesmo turno
    // reutiliza o pedido persistido, mesmo depois de um reinício.
    let entry = this._find(turnId, toolCallId)
    if (!entry) {
      const existing = this._durableForCall(turnId, toolCallId)
      if (existing) {
        if (existing.status === 'approved') return true
        if (existing.status === 'denied' || existing.status === 'expired') return false
        entry = this._hydrate(existing)
      }
    }
    if (entry) {
      if (entry.status === 'approved') return true
      if (entry.status === 'denied' || entry.status === 'expired') return false
      return this._wait(entry, signal)
    }
    const grant = this.durable?.findApprovalGrant({ threadId, tool, reason })
    if (grant) {
      this.store.addAudit({
        kind: 'approval-delegated',
        turnId,
        botId: bot?.id ?? null,
        groupId,
        tool,
        args: redact(args),
        risk: reason,
        approvalId: grant.id,
        result: `grant:${grant.id}`
      })
      this.durable?.appendEvent({ type: 'approval.delegated', turnId, approvalId: grant.id, data: { tool, threadId, grantId: grant.id } })
      this.emit({ type: 'approval.delegated', grant, tool, turnId, threadId })
      return true
    }
    const id = uid('ask')
    const turn = turnId ? this.durable?.getTurn(turnId) : null
    const effectiveTimeout = Math.max(1000, Number(timeoutMs) || 300000, turn?.deadlineAt ? Number(turn.deadlineAt) - now() + 60000 : 0)
    entry = {
      id,
      botId: bot?.id ?? null,
      botName: bot?.name ?? 'Bot',
      groupId,
      tool,
      args: redact(args),
      reason,
      risk: reason,
      turnId,
      toolCallId,
      threadId,
      parentTurnId,
      delegatedScope: 'call',
      createdAt: now(),
      expiresAt: now() + effectiveTimeout,
      restored: false,
      status: 'pending',
      resolve: null,
      waiters: [],
      timer: null
    }
    this.pending.set(id, entry)
    this.durable?.createApproval({
      id,
      botId: entry.botId,
      groupId,
      tool,
      args: entry.args,
      reason,
      turnId,
      toolCallId,
      threadId,
      parentTurnId,
      timeoutMs: effectiveTimeout
    })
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
    this.durable?.appendEvent({ type: 'approval.requested', turnId, approvalId: id, data: { tool, toolCallId, botId: entry.botId } })
    this.emit({ type: 'approval.requested', approval: this.publicEntry(entry) })
    return this._wait(entry, signal)
  }

  resolve(id, approved, note = '', { scope = 'call' } = {}) {
    const entry = this.pending.get(id)
    const durable = this.durable?.getApproval(id)
    if (!entry && !durable) return false
    if (entry?.timer) clearTimeout(entry.timer)
    this.pending.delete(id)
    const source = entry ?? durable
    const delegatedScope = approved && scope === 'thread' && source?.threadId ? 'thread' : 'call'
    this.durable?.updateApproval(id, {
      status: approved ? 'approved' : 'denied',
      result: approved ? 'approved' : `denied${note ? `:${note}` : ''}`,
      delegatedScope,
      resolvedAt: now()
    })
    if (delegatedScope === 'thread') {
      const grant = this.durable?.addApprovalGrant({
        threadId: source.threadId,
        tool: source.tool,
        reason: source.reason,
        createdBy: 'human'
      })
      if (grant) this.durable?.appendEvent({ type: 'approval.granted', turnId: source.turnId, approvalId: id, data: { grantId: grant.id, threadId: source.threadId, tool: source.tool, reason: source.reason } })
    }
    this.store.addAudit({
      kind: 'approval-result',
      turnId: source?.turnId,
      botId: source?.botId,
      groupId: source?.groupId,
      tool: source?.tool,
      args: source?.args,
      risk: source?.reason,
      approvalId: id,
      result: approved ? 'approved' : `denied${note ? `:${note}` : ''}`
    })
    this.durable?.appendEvent({ type: 'approval.resolved', turnId: source?.turnId, approvalId: id, data: { approved: Boolean(approved), note, delegatedScope } })
    this.emit({ type: 'approval.resolved', id, approved, delegatedScope })
    for (const resolve of entry?.waiters ?? []) resolve(Boolean(approved))
    return true
  }

  denyAll(reason = 'kill switch') {
    for (const id of [...this.pending.keys()]) this.resolve(id, false, reason)
  }
}
