import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

test('compare committed PR paths and keep potential impact separate from observations', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'receipt-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const git = (...args) =>
    execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
  const write = (path, source) => {
    const file = join(cwd, 'src/lib', path)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, source)
  }
  const commit = () => {
    git('add', '.')
    git(
      '-c',
      'user.name=Fixture',
      '-c',
      'user.email=test@example.org',
      '-c',
      'commit.gpgsign=false',
      'commit',
      '-qm',
      'fixture'
    )
    return git('rev-parse', 'HEAD')
  }
  git('init', '-q', '-b', 'base')
  write('owner/index.ts', 'export const x = 1')
  write('consumer/a.ts', "import { x } from '@src/lib/owner'")
  write('ignored/a.test.ts', "import { x } from '@src/lib/owner'")
  const ancestor = commit()
  git('checkout', '-qb', 'feature')
  write('owner/index.ts', 'export const x = 2')
  write('another/a.test.ts', '// test')
  const head = commit()
  git('checkout', '-q', 'base')
  write('unrelated/b.ts', '// base only')
  commit()
  const script = fileURLToPath(
    new URL('./architecture-receipt.mjs', import.meta.url)
  )
  const run = (...args) =>
    execFileSync(process.execPath, [script, ...args, 'base', 'feature'], {
      cwd,
      encoding: 'utf8',
    })
  const raw = run()
  const receipt = JSON.parse(raw)
  assert.equal(receipt.base, ancestor)
  assert.equal(receipt.head, head)
  assert.deepEqual(receipt.changeSurface.concerns, ['owner'])
  assert.deepEqual(receipt.changeSurface.paths, [
    'src/lib/another/a.test.ts',
    'src/lib/owner/index.ts',
  ])
  assert.deepEqual(
    receipt.potentialImpact.otherConcernsReferencingChangedModulesByAlias,
    { base: ['consumer'], head: ['consumer'] }
  )
  assert.equal(receipt.observedImpact, null)
  const review = run('--review')
  assert.match(review, /Bypassing/)
  assert.ok(review.endsWith(raw))
})
