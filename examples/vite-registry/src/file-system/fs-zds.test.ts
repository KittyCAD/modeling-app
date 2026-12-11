import assert from 'node:assert/strict'
import { lstat, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { FileTooLarge } from './contract.ts'
import { mountFsZds } from './fs-zds.ts'

test('a mounted backing lists scoped entries and bounds text reads', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'workspace-fs-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await writeFile(join(root, 'main.kcl'), 'example')
  await symlink('main.kcl', join(root, 'shortcut'))
  const reads: string[] = []
  const fs = mountFsZds({
    join,
    readdir,
    stat: (path) => lstat(path),
    async readFileBounded(path, maxBytes) {
      assert.equal(maxBytes, 7)
      reads.push(path)
      return new TextEncoder().encode('example')
    },
  }, root)
  const signal = AbortSignal.timeout(1000)
  assert.deepEqual(await fs.list([], signal), [{ name: 'main.kcl', kind: 'file' }])
  assert.equal(new TextDecoder().decode(await fs.read(['main.kcl'], 7, signal)), 'example')
  await assert.rejects(fs.read(['main.kcl'], 1, signal), FileTooLarge)
  await assert.rejects(fs.read(['shortcut'], 7, signal), /Unsupported entry/)
  await assert.rejects(fs.list(['..'], signal), /relative to the opened resource/)
  assert.deepEqual(reads, [join(root, 'main.kcl')])
})
