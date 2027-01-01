const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { test } = require('node:test')

test('verify the flat App Tests archive before installing just the KCL files', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kcl-reuse-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const dest = path.join(root, 'rust/kcl-wasm-lib/pkg')
  const staged = path.join(root, 'prepared-kcl')
  fs.mkdirSync(dest, { recursive: true })
  const names = ['.js', '.d.ts', '_bg.wasm', '_bg.wasm.d.ts'].map(
    (suffix) => 'kcl_wasm_lib' + suffix
  )
  for (const name of names) fs.writeFileSync(path.join(dest, name), name)
  for (const tool of ['rustc', 'wasm-pack'])
    fs.writeFileSync(path.join(root, tool), '#!/bin/sh\necho version\n', {
      mode: 0o700,
    })
  const git = (...args) =>
    execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
  git('init', '-q')
  for (const lock of ['package-lock.json', 'rust/Cargo.lock']) {
    fs.writeFileSync(path.join(root, lock), lock)
    git('add', lock)
  }
  git(
    '-c',
    'user.name=test',
    '-c',
    'user.email=test@example.invalid',
    'commit',
    '--no-gpg-sign',
    '-qm',
    'locks'
  )
  const env = {
    ...process.env,
    PATH: root + ':' + process.env.PATH,
    GITHUB_RUN_ID: '17',
    GITHUB_RUN_ATTEMPT: '2',
    GITHUB_SHA: git('rev-parse', 'HEAD'),
    RUNNER_TEMP: root,
    PRODUCER: '17/2',
  }
  const run = (mode) =>
    execFileSync(process.execPath, [require.resolve('./package.cjs'), mode], {
      cwd: root,
      env,
      stdio: 'pipe',
    })
  run('record')
  fs.renameSync(dest, staged)
  const receipt = path.join(staged, 'kcl-receipt.json')
  const valid = JSON.parse(fs.readFileSync(receipt))
  for (const change of [
    { version: 0 },
    { producer: '17/1' },
    { producer: '16/2' },
    { commit: 'other' },
    { tree: 'other' },
    { tools: ['different'] },
    { optimized: false },
    { locks: [] },
    { files: [] },
  ]) {
    fs.writeFileSync(receipt, JSON.stringify({ ...valid, ...change }))
    assert.throws(() => run('restore'))
  }
  fs.writeFileSync(receipt, JSON.stringify(valid))
  const extra = path.join(staged, 'extra')
  fs.writeFileSync(extra, 'unexpected')
  assert.throws(() => run('restore'))
  fs.unlinkSync(extra)
  for (const name of names) {
    const file = path.join(staged, name)
    fs.unlinkSync(file)
    assert.throws(() => run('restore'))
    fs.writeFileSync(file, 'corrupt')
    assert.throws(() => run('restore'))
    fs.writeFileSync(file, name)
  }
  fs.appendFileSync(path.join(root, 'rust/Cargo.lock'), 'drift')
  assert.throws(() => run('restore'))
  git('restore', 'rust/Cargo.lock')
  assert.equal(fs.existsSync(dest), false)
  run('restore')
  assert.deepEqual(fs.readdirSync(dest).sort(), names.sort())
  for (const name of names)
    assert.equal(fs.readFileSync(path.join(dest, name), 'utf8'), name)
  assert.equal(
    fs.existsSync(path.join(root, 'public/preview-rhino/reader.mjs')),
    false
  )
  assert.equal(
    fs.existsSync(path.join(root, 'rust/display-tessellation/pkg')),
    false
  )
})
