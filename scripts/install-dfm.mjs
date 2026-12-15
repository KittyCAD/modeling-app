import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const release = 'dfm-cli-v0.1.0-preview.1'
const target = process.argv[2] ?? `${process.platform}-${process.arch}`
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
const directory = fileURLToPath(new URL('../assets/dfm/', import.meta.url))
mkdirSync(directory, { recursive: true })
execFileSync('tar', ['-xzf', '-', '-C', directory], { input: archive })
