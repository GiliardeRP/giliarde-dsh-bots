import test from 'node:test'
import assert from 'node:assert/strict'
import { classifyInput } from '../src/dispatcher.js'

test('classifica status, steer, cancelamento e conversa sem LLM', () => {
  assert.equal(classifyInput('como está o andamento?').kind, 'status')
  assert.equal(classifyInput('quantos por cento?').kind, 'status')
  assert.equal(classifyInput('mude a prioridade para X').kind, 'steer')
  assert.equal(classifyInput('pare tudo').kind, 'cancel')
  assert.equal(classifyInput('bom dia').kind, 'conversation')
  assert.equal(classifyInput('').kind, 'empty')
})
