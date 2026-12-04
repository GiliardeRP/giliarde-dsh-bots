import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'

test('sidebar tem versão carregada e autoria com LinkedIn', async () => {
  const source = await fs.readFile(new URL('../client.js', import.meta.url), 'utf8')
  assert.match(source, /const PLUGIN_VERSION = '\d+\.\d+\.\d+'/)
  assert.match(source, /DSH Bots · v\$\{state\.version \?\? PLUGIN_VERSION\}/)
  assert.match(source, /by Giliarde Reis Pereira/)
  assert.match(source, /https:\/\/www\.linkedin\.com\/in\/giliarde-reis-pereira\//)
  assert.match(source, /target: '_blank'/)
  assert.match(source, /min-height:var\(--bots-composer-h,108px\)/)
  assert.match(source, /text-align:center/)
  assert.match(source, /setProperty\('--bots-composer-h'/)
})

test('interface não depende de botão manual de recarga no topo', async () => {
  const source = await fs.readFile(new URL('../client.js', import.meta.url), 'utf8')
  assert.doesNotMatch(source, /Recarregar/)
  assert.match(source, /visibilitychange/)
  assert.match(source, /setInterval\(reconcile, 60000\)/)
  assert.match(source, /dados sincronizados automaticamente/)
})
