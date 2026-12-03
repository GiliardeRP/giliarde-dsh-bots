import test from 'node:test'
import assert from 'node:assert/strict'
import { capabilitiesFor, capabilityDenied } from '../src/capabilities.js'

test('T30 capabilities preservam exatamente read, write e root', () => {
  const read = capabilitiesFor({ permissionLevel: 'read' })
  assert.equal(read.read, true)
  assert.equal(read.write, false)
  assert.equal(read.root, false)
  assert.equal(read.approvals, true)
  assert.match(capabilityDenied({ permissionLevel: 'read' }, 'bash', { command: 'ls' }), /somente leitura/)
  assert.match(capabilityDenied({ permissionLevel: 'read' }, 'write', { path: 'a' }), /somente leitura/)
  assert.equal(capabilityDenied({ permissionLevel: 'read' }, 'read', { path: 'a' }), null)

  const write = capabilitiesFor({ permissionLevel: 'write' })
  assert.equal(write.write, true)
  assert.equal(write.root, false)
  assert.match(capabilityDenied({ permissionLevel: 'write' }, 'bash', { command: 'sudo id' }), /não permite root/)
  assert.equal(capabilityDenied({ permissionLevel: 'write' }, 'bash', { command: 'ls -la' }), null)

  const root = capabilitiesFor({ permissionLevel: 'root' })
  assert.equal(root.write, true)
  assert.equal(root.root, true)
  assert.equal(root.approvals, false)
  assert.equal(capabilityDenied({ permissionLevel: 'root' }, 'bash', { command: 'sudo id' }), null)
  assert.equal(capabilityDenied({ permissionLevel: 'root' }, 'write', { path: '/etc/hosts' }), null)
})

test('T31 nível desconhecido degrada para write, nunca para root', () => {
  const caps = capabilitiesFor({ permissionLevel: 'admin' })
  assert.equal(caps.level, 'write')
  assert.equal(caps.root, false)
  assert.match(capabilityDenied({ permissionLevel: 'admin' }, 'bash', { command: 'sudo id' }), /não permite root/)
})
