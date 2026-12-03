export function classifyInput(text) {
  const value = String(text ?? '').trim()
  if (!value) return { kind: 'empty' }
  if (/^(?:pare|parar|cancele|cancelar|aborte)\b/iu.test(value)) return { kind: 'cancel' }
  if (/(?:como está|andamento|status|progresso|quantos? por cento|terminou\?)/iu.test(value)) return { kind: 'status' }
  if (/(?:mude|altere|troque|corrija|na verdade|em vez de|acrescente|inclua|priorize)/iu.test(value)) return { kind: 'steer' }
  return { kind: 'conversation' }
}
