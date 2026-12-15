import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, cpSync, mkdirSync, renameSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const release = 'dfm-cli-v0.1.0-preview.1'
const directory = fileURLToPath(new URL('../assets/dfm/', import.meta.url))
const host = `${process.platform}-${process.arch}`

// npm run install:dfm -- --local ../dfm stages a locally built helper with its own patterns.
if (process.argv[2] === '--local') {
  if (!process.argv[3])
    throw new Error('Expected the path to the DfM workspace')
  const source = resolve(process.argv[3])
  const destination = join(directory, host)
  const binary = process.platform === 'win32' ? 'dfm_cli.exe' : 'dfm_cli'
  mkdirSync(destination, { recursive: true })
  const installed = join(destination, binary)
  copyFileSync(join(source, 'target', 'release', binary), installed + '.new')
  cpSync(join(source, 'assets', 'patterns'), join(destination, 'patterns'), {
    recursive: true,
  })
  renameSync(installed + '.new', installed)
  process.exit(0)
}

const target = process.argv[2] ?? host
const digests = new Map([
  [
    'darwin-arm64',
    '9417acebbe086d61acbe0640caf47a8a598aaa1cc9e96492a606d1937c082cdb',
  ],
])
const expected = digests.get(target)
if (!expected) throw new Error(`No DfM release for ${target}`)

const archive = execFileSync(
  'gh',
  [
    'release',
    'download',
    release,
    '--repo',
    'KittyCAD/dfm',
    '--pattern',
    `dfm-cli-0.1.0-${target}.tar.gz`,
    '--output',
    '-',
  ],
  { maxBuffer: 32 * 1024 * 1024 }
)
if (createHash('sha256').update(archive).digest('hex') !== expected) {
  throw new Error('Unexpected DfM archive checksum')
}
mkdirSync(directory, { recursive: true })
execFileSync('tar', ['-xzf', '-', '-C', directory], { input: archive })
