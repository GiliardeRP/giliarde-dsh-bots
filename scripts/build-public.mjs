import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const stage = path.join(root, 'dist', '.public-package')
const out = path.join(root, 'dist')
fs.rmSync(stage, { recursive: true, force: true })
fs.mkdirSync(stage, { recursive: true })

for (const item of ['index.js', 'client.js', 'src', 'cordis.patch.yml', 'locale', 'icon.svg', 'README.md', 'INSTALACAO.md', 'AUTHORS.md', 'LICENSE']) {
  fs.cpSync(path.join(root, item), path.join(stage, item), { recursive: true })
}
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
pkg.name = 'giliarde-dsh-bots'
pkg.private = false
pkg.version = pkg.version
pkg.author = 'Giliarde'
pkg.publishConfig = { access: 'public' }
fs.writeFileSync(path.join(stage, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`)

for (const file of ['client.js', 'cordis.patch.yml', 'README.md', 'INSTALACAO.md']) {
  const target = path.join(stage, file)
  if (!fs.existsSync(target)) continue
  fs.writeFileSync(target, fs.readFileSync(target, 'utf8').replaceAll('@local/dsh-bots', 'giliarde-dsh-bots'))
}
const readme = path.join(stage, 'README.md')
let readmeText = fs.readFileSync(readme, 'utf8')
readmeText = readmeText.replace(/O relatório de entrega,[\s\S]*?\(docs\/RELATORIO\.md\)\./u, 'Instalação e requisitos estão na seção **Instalação** abaixo.')
readmeText = readmeText.replaceAll('[INSTALACAO.md](INSTALACAO.md)', 'INSTALACAO.md')
fs.writeFileSync(readme, readmeText)

execFileSync('npm', ['pack', '--pack-destination', out], { cwd: stage, stdio: 'inherit' })
fs.rmSync(stage, { recursive: true, force: true })
console.log(`Pacote público gerado em ${path.join(out, `giliarde-dsh-bots-${pkg.version}.tgz`)}`)
