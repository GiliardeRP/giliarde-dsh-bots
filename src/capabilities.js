// Matriz de capacidades por nível de permissão. Ela reproduz exatamente o
// contrato histórico read/write/root: read bloqueia execução e escrita; write
// permite bash sem escalada; root não reduz nenhuma capacidade e continua
// sujeito apenas ao guard textual do journal do DSH no runner.
const LEVELS = { read: 0, write: 1, root: 2 }

const READ_BLOCKED = new Set([
  'bash', 'write', 'write_many', 'run_script', 'edit', 'create_bot',
  'send_bot_message', 'computer_mouse', 'computer_type', 'computer_key',
  'computer_open_app', 'computer_scroll'
])

export function normalizeLevel(value) {
  return Object.hasOwn(LEVELS, value) ? value : 'write'
}

export function capabilitiesFor(bot) {
  const level = normalizeLevel(bot?.permissionLevel)
  return {
    level,
    read: true,
    write: level !== 'read',
    root: level === 'root',
    approvals: level !== 'root',
    tools: [...READ_BLOCKED]
  }
}

export function capabilityDenied(bot, toolName, args = {}) {
  const level = normalizeLevel(bot?.permissionLevel)
  if (level === 'read' && READ_BLOCKED.has(toolName)) {
    return `Permissão somente leitura: ${toolName} bloqueado. Eleve o nível no botão de permissões ao lado do @.`
  }
  if (level === 'write' && toolName === 'bash') {
    const command = String(args?.command ?? '')
    if (/\b(?:sudo|su|pkexec|doas)\b/u.test(command)) {
      return 'Permissão leitura/escrita não permite root. Selecione Root no botão de permissões.'
    }
  }
  return null
}
