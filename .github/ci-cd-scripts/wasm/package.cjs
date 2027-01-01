// App Tests adds one receipt to its normal, flat prepared-wasm archive.
// Consumers only install the four expected KCL files after all checks pass.
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

const pkg = 'rust/kcl-wasm-lib/pkg'
const files = ['.js', '.d.ts', '_bg.wasm', '_bg.wasm.d.ts'].map(
  (suffix) => 'kcl_wasm_lib' + suffix
)
const receipt = 'kcl-receipt.json'

function read(file) {
  assert.ok(fs.lstatSync(file).isFile(), 'Expected regular file: ' + file)
  return fs.readFileSync(file)
}

function manifest(root, directory, producer) {
  const run = (cmd, ...args) =>
    execFileSync(cmd, args, { cwd: root, encoding: 'utf8' }).trim()
  const locks = ['package-lock.json', 'rust/Cargo.lock']
  run('git', 'diff', '--exit-code', '--quiet', 'HEAD', '--', ...locks)
  const commit = run('git', 'rev-parse', 'HEAD')
  assert.equal(commit, process.env.GITHUB_SHA)
  const hash = (dir, name) =>
    createHash('sha256')
      .update(read(path.join(dir, name)))
      .digest('hex')
  const tools = [
    process.version,
    run('rustc', '--version'),
    run('wasm-pack', '--version'),
  ]
  assert.ok(tools.every(Boolean))
  assert.match(producer, /^[0-9]+\/[0-9]+$/)
  return {
    version: 1,
    producer,
    commit,
    tree: run('git', 'rev-parse', 'HEAD^{tree}'),
    optimized: true,
    tools,
    locks: locks.map((name) => hash(root, name)),
    files: files.map((name) => hash(directory, name)),
  }
}

function restore(root, staged, expected) {
  assert.deepEqual(fs.readdirSync(staged).sort(), [...files, receipt].sort())
  assert.deepEqual(JSON.parse(read(path.join(staged, receipt))), expected)
  const dest = path.join(root, pkg)
  fs.mkdirSync(dest, { recursive: true })
  for (const name of files)
    fs.copyFileSync(path.join(staged, name), path.join(dest, name))
}

if (require.main === module) {
  const { GITHUB_RUN_ID, GITHUB_RUN_ATTEMPT, PRODUCER, RUNNER_TEMP } =
    process.env
  const root = process.cwd()
  if (process.argv[2] === 'record') {
    assert.notEqual(process.env.VERCEL_ENV, 'preview')
    assert.ok(!process.env.SKIP_WASM_OPT)
    const directory = path.join(root, pkg)
    const data = manifest(
      root,
      directory,
      GITHUB_RUN_ID + '/' + GITHUB_RUN_ATTEMPT
    )
    fs.writeFileSync(path.join(directory, receipt), JSON.stringify(data))
  } else {
    assert.equal(process.argv[2], 'restore')
    const staged = path.join(RUNNER_TEMP, 'prepared-kcl')
    restore(root, staged, manifest(root, staged, PRODUCER))
  }
}
