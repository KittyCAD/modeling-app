const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { test } = require('node:test')
const {
  INSTRUMENTATION,
  resolvePlan,
  readPlan,
  prepare,
  createAppManifest,
  verifyApp,
  verifyPair,
  createWasmManifest,
} = require('./build-comparison.cjs')

function git(root, ...args) {
  return execFileSync('git', ['-C', root, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
}

function write(root, name, contents) {
  fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true })
  fs.writeFileSync(path.join(root, name), contents)
}

function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'interaction-build-'))
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }))
  const root = path.join(directory, 'candidate')
  fs.mkdirSync(root)
  git(root, 'init', '-q')
  git(root, 'config', 'user.name', 'Build manifest test')
  git(root, 'config', 'user.email', 'build-manifest@example.invalid')
  git(root, 'config', 'commit.gpgsign', 'false')
  write(
    root,
    '.gitignore',
    '.vite/\nrust/kcl-wasm-lib/pkg/\nrust/kcl-lib/bindings/\ninteraction-build-manifest.json\n'
  )
  for (const name of INSTRUMENTATION)
    write(root, name, 'base instrumentation\n')
  write(root, 'package-lock.json', '{"lockfileVersion":3}\n')
  write(root, 'rust/Cargo.lock', 'version = 4\n')
  write(
    root,
    'rust/kcl-lib/tests/named_views_hide_extrude/input.kcl',
    'base workload\n'
  )
  git(root, 'add', '.')
  git(root, 'commit', '-qm', 'Base without comparison harness')
  const base = git(root, 'rev-parse', 'HEAD')
  write(root, 'e2e/performance/comparison.ts', 'comparison harness\n')
  for (const name of INSTRUMENTATION)
    write(root, name, 'shared instrumentation\n')
  git(root, 'add', '.')
  git(root, 'commit', '-qm', 'Add comparison harness')
  const candidate = git(root, 'rev-parse', 'HEAD')
  const baseRoot = path.join(directory, 'base')
  git(root, 'worktree', 'add', '--detach', baseRoot, base)
  return { root, baseRoot, base, candidate }
}

function artifacts(root) {
  write(
    root,
    'rust/kcl-wasm-lib/pkg/kcl_wasm_lib_bg.wasm',
    Buffer.from([0, 97, 115, 109])
  )
  write(root, 'rust/kcl-wasm-lib/pkg/kcl_wasm_lib.js', 'export default {};\n')
  write(
    root,
    'rust/kcl-lib/bindings/Settings.ts',
    'export type Settings = {};\n'
  )
  write(root, '.vite/build/main.js', "console.log('fixture application');\n")
  createWasmManifest(root, {
    node: process.version,
    rust: 'test input',
    wasmPack: 'test input',
  })
}

test('bootstrap is allowed only while the immutable base lacks the harness', (t) => {
  const { root, base, candidate } = fixture(t)
  const bootstrap = resolvePlan(root, 'push', { before: base }, candidate)
  assert.equal(bootstrap.harnessCommit, candidate)
  assert.equal(bootstrap.harnessSource, 'bootstrap-candidate')

  write(
    root,
    'e2e/performance/comparison.ts',
    'candidate changed its benchmark\n'
  )
  git(root, 'add', '.')
  git(root, 'commit', '-qm', 'Change candidate harness')
  const next = git(root, 'rev-parse', 'HEAD')
  const normal = resolvePlan(root, 'push', { before: candidate }, next)
  assert.equal(normal.harnessCommit, candidate)
  assert.equal(normal.harnessSource, 'base')
  assert.equal(
    resolvePlan(root, 'workflow_dispatch', {}, next).calibration,
    'manual-aa'
  )
  assert.throws(
    () =>
      resolvePlan(
        root,
        'pull_request',
        { pull_request: { base: { sha: base }, head: { sha: candidate } } },
        candidate
      ),
    /not the merge/
  )
})

test('PR comparison uses the tested baseline when the event base is behind', (t) => {
  const { root, baseRoot, base, candidate } = fixture(t)
  write(baseRoot, 'main-change.txt', 'Main advanced after the event\n')
  git(baseRoot, 'add', '.')
  git(baseRoot, 'commit', '-qm', 'Advance main')
  const mergeBase = git(baseRoot, 'rev-parse', 'HEAD')
  git(root, 'checkout', '--detach', mergeBase)
  git(
    root,
    'merge',
    '--no-ff',
    candidate,
    '-m',
    'Test current main with PR head'
  )
  const merge = git(root, 'rev-parse', 'HEAD')
  const event = {
    pull_request: { base: { sha: base }, head: { sha: candidate } },
  }
  const plan = resolvePlan(root, 'pull_request', event, merge)
  assert.equal(plan.baseCommit, mergeBase)
  assert.equal(plan.eventBaseCommit, base)
  assert.equal(plan.candidateCommit, merge)
  assert.equal(plan.prHeadCommit, candidate)
  const file = path.join(root, 'plan.json')
  fs.writeFileSync(file, JSON.stringify(plan))
  assert.deepEqual(readPlan(file), plan)
  for (const invalid of [
    { ...plan, eventBaseCommit: null },
    { ...plan, eventBaseCommit: 'not-a-commit' },
    { ...plan, prHeadCommit: null },
    { ...plan, event: 'push' },
  ]) {
    fs.writeFileSync(file, JSON.stringify(invalid))
    assert.throws(() => readPlan(file), /Invalid comparison plan/)
  }
  assert.throws(
    () =>
      resolvePlan(
        root,
        'pull_request',
        { pull_request: { base: { sha: base }, head: { sha: mergeBase } } },
        merge
      ),
    /not the merge/
  )
  const unrelatedBase = git(
    root,
    'commit-tree',
    `${base}^{tree}`,
    '-m',
    'Unrelated base'
  )
  assert.throws(
    () =>
      resolvePlan(
        root,
        'workflow_dispatch',
        { inputs: { 'baseline-ref': unrelatedBase } },
        candidate
      ),
    /Manual calibration does not accept a baseline ref/
  )
  assert.throws(
    () =>
      resolvePlan(
        root,
        'pull_request',
        {
          pull_request: {
            base: { sha: unrelatedBase },
            head: { sha: candidate },
          },
        },
        merge
      ),
    /Event base is not an ancestor/
  )
  const threeParentMerge = git(
    root,
    'commit-tree',
    `${merge}^{tree}`,
    '-p',
    mergeBase,
    '-p',
    candidate,
    '-p',
    unrelatedBase,
    '-m',
    'Unsupported merge shape'
  )
  assert.throws(
    () => resolvePlan(root, 'pull_request', event, threeParentMerge),
    /not the merge/
  )
})

test('real manifest producer and consumer reject mixed builds, lock drift, and changed payloads', (t) => {
  const { root, baseRoot, base, candidate } = fixture(t)
  const plan = resolvePlan(root, 'push', { before: base }, candidate)
  artifacts(baseRoot)
  artifacts(root)
  prepare(baseRoot, root, plan, 'base')
  prepare(root, root, plan, 'candidate')
  createAppManifest(baseRoot, root, plan, 'base')
  createAppManifest(root, root, plan, 'candidate')
  assert.doesNotThrow(() => verifyApp(baseRoot, root, plan, 'base'))
  assert.doesNotThrow(() => verifyApp(root, root, plan, 'candidate'))
  assert.doesNotThrow(() => verifyPair(baseRoot, root, plan))
  assert.throws(
    () => verifyApp(baseRoot, root, plan, 'candidate'),
    /Application variant/
  )

  for (const [name, expected] of [
    ['.vite/build/main.js', /Application build files/],
    ['rust/kcl-wasm-lib/pkg/kcl_wasm_lib_bg.wasm', /Wasm artifacts/],
    ['rust/kcl-lib/bindings/Settings.ts', /Wasm artifacts/],
    ['package-lock.json', /Committed file/],
    ['rust/Cargo.lock', /Committed file/],
  ]) {
    const file = path.join(baseRoot, name)
    const original = fs.readFileSync(file)
    fs.appendFileSync(file, 'changed')
    assert.throws(() => verifyApp(baseRoot, root, plan, 'base'), expected, name)
    fs.writeFileSync(file, original)
  }

  const wasmManifest = 'rust/kcl-wasm-lib/pkg/interaction-wasm-manifest.json'
  const original = fs.readFileSync(path.join(baseRoot, wasmManifest))
  fs.copyFileSync(
    path.join(root, wasmManifest),
    path.join(baseRoot, wasmManifest)
  )
  assert.throws(
    () => verifyApp(baseRoot, root, plan, 'base'),
    /Wasm source commit/
  )
  fs.writeFileSync(path.join(baseRoot, wasmManifest), original)

  fs.unlinkSync(path.join(baseRoot, '.vite/build/main.js'))
  assert.throws(
    () => verifyApp(baseRoot, root, plan, 'base'),
    /Empty build artifact/
  )
  write(
    root,
    'rust/kcl-lib/tests/named_views_hide_extrude/input.kcl',
    'changed workload\n'
  )
  assert.throws(
    () => verifyApp(root, root, plan, 'candidate'),
    /Committed file/
  )
})

test('real manifests support committed lockfiles larger than the Git output buffer', (t) => {
  const { root, baseRoot, base } = fixture(t)
  const lockfile = JSON.stringify({
    lockfileVersion: 3,
    packages: {
      '': { name: 'large-lockfile-fixture', description: 'x'.repeat(2 ** 21) },
    },
  })
  write(root, 'package-lock.json', lockfile)
  git(root, 'add', 'package-lock.json')
  git(root, 'commit', '-qm', 'Commit large lockfile')
  const candidate = git(root, 'rev-parse', 'HEAD')
  const plan = resolvePlan(root, 'push', { before: base }, candidate)
  artifacts(baseRoot)
  artifacts(root)
  for (const [directory, variant] of [
    [baseRoot, 'base'],
    [root, 'candidate'],
  ]) {
    prepare(directory, root, plan, variant)
    createAppManifest(directory, root, plan, variant)
  }
  assert.doesNotThrow(() => verifyPair(baseRoot, root, plan))
  fs.appendFileSync(path.join(root, 'package-lock.json'), '\n')
  assert.throws(
    () => verifyPair(baseRoot, root, plan),
    /Committed file package-lock.json/
  )
})

test('manual calibration fixes both sources to the triggered commit and rejects baseline inputs', (t) => {
  const { root, base, candidate } = fixture(t)
  const plan = resolvePlan(root, 'workflow_dispatch', {}, candidate)
  assert.equal(plan.baseCommit, candidate)
  assert.equal(plan.candidateCommit, candidate)
  assert.equal(plan.harnessCommit, candidate)
  assert.equal(plan.calibration, 'manual-aa')
  assert.equal(plan.calibrationFault, 'none')
  for (const baseline of [base, candidate, 'main', '']) {
    assert.throws(
      () =>
        resolvePlan(
          root,
          'workflow_dispatch',
          { inputs: { 'baseline-ref': baseline } },
          candidate
        ),
      /Manual calibration does not accept a baseline ref/
    )
  }
  const file = path.join(root, 'plan.json')
  fs.writeFileSync(file, JSON.stringify(plan))
  assert.deepEqual(readPlan(file), plan)
  for (const invalid of [
    {
      ...plan,
      baseCommit: base,
      harnessCommit: base,
      calibration: 'none',
    },
    { ...plan, candidateCommit: base, calibration: 'none' },
  ]) {
    fs.writeFileSync(file, JSON.stringify(invalid))
    assert.throws(() => readPlan(file), /Invalid comparison plan/)
  }
})

test('injected calibration is confined to explicit manual A/A plans', (t) => {
  const { root, base, candidate } = fixture(t)
  for (const fault of ['first', 'warm', 'stall']) {
    const event = {
      inputs: { 'calibration-fault': fault },
    }
    const plan = resolvePlan(root, 'workflow_dispatch', event, candidate)
    assert.equal(plan.calibration, 'manual-aa')
    assert.equal(plan.calibrationFault, fault)
    const file = path.join(root, 'plan.json')
    fs.writeFileSync(file, JSON.stringify(plan))
    assert.deepEqual(readPlan(file), plan)
    fs.writeFileSync(file, JSON.stringify({ ...plan, event: 'push' }))
    assert.throws(() => readPlan(file), /Invalid comparison plan/)
    assert.throws(
      () =>
        resolvePlan(
          root,
          'workflow_dispatch',
          { inputs: { ...event.inputs, 'baseline-ref': base } },
          candidate
        ),
      /Manual calibration does not accept a baseline ref/
    )
    assert.throws(
      () => resolvePlan(root, 'push', { ...event, before: base }, candidate),
      /require manual dispatch with identical commits/
    )
    assert.throws(
      () =>
        resolvePlan(
          root,
          'pull_request',
          {
            ...event,
            pull_request: { base: { sha: base }, head: { sha: candidate } },
          },
          candidate
        ),
      /require manual dispatch with identical commits/
    )
  }
  assert.throws(
    () =>
      resolvePlan(
        root,
        'workflow_dispatch',
        {
          inputs: { 'calibration-fault': 'unknown' },
        },
        candidate
      ),
    /Invalid calibration fault/
  )
})

test('manual A/A rejects independently valid builds with different bytes', (t) => {
  const { root, base, candidate } = fixture(t)
  const baseRoot = path.join(path.dirname(root), 'same-commit-base')
  git(root, 'worktree', 'add', '--detach', baseRoot, candidate)
  const plan = resolvePlan(root, 'workflow_dispatch', {}, candidate)
  for (const [directory, variant] of [
    [baseRoot, 'base'],
    [root, 'candidate'],
  ]) {
    artifacts(directory)
    prepare(directory, baseRoot, plan, variant)
    createAppManifest(directory, baseRoot, plan, variant)
  }
  assert.doesNotThrow(() => verifyPair(baseRoot, root, plan))
  write(
    root,
    '.vite/build/main.js',
    'a different, independently manifested build\n'
  )
  createAppManifest(root, baseRoot, plan, 'candidate')
  assert.doesNotThrow(() => verifyApp(root, baseRoot, plan, 'candidate'))
  assert.throws(
    () => verifyPair(baseRoot, root, plan),
    /A\/A application build identity/
  )
  // The measuring checkout must also match the dispatched commit, even if its
  // downloaded artifact and manifest came from the correct calibration build.
  git(root, 'checkout', '--detach', base)
  assert.throws(() => verifyPair(baseRoot, root, plan), /Application commit/)
})

test('only an exact main candidate supplies a complete, verified base', (t) => {
  const { restore } = require('./reuse-wasm.cjs')
  const { root, baseRoot: producer, base, candidate } = fixture(t)
  const consumer = path.join(root, '..', 'consumer')
  git(root, 'worktree', 'add', '--detach', consumer, base)
  const tools = {
    node: process.version,
    rust: 'rustc test',
    wasmPack: 'wasm-pack test',
  }
  const run = {
    id: 123,
    event: 'push',
    head_branch: 'main',
    conclusion: 'success',
    head_sha: base,
    head_repository: {
      full_name: process.env.GITHUB_REPOSITORY ?? 'KittyCAD/modeling-app',
    },
    path: '.github/workflows/interaction-performance-regression.yml',
  }
  const parts = {
    wasm: 'rust/kcl-wasm-lib/pkg',
    'ts-rs-bindings': 'rust/kcl-lib/bindings',
    'display-tessellation': 'rust/display-tessellation/pkg',
    'preview-reader': 'public/preview-rhino',
  }
  for (const app of [producer, consumer]) {
    write(app, 'rust/display-tessellation/Cargo.toml', 'present')
    write(app, 'tools/preview-3dm/build.sh', 'present')
  }
  write(
    producer,
    'rust/display-tessellation/pkg/display_tessellation_bg.wasm',
    'display'
  )
  write(producer, 'public/preview-rhino/reader.mjs', 'reader')
  write(producer, 'public/preview-rhino/reader.wasm', 'reader binary')
  artifacts(producer)
  const manifest = createWasmManifest(producer, tools)

  let downloads = 0
  const request =
    (change = {}, modify = () => {}) =>
    (command, ...args) => {
      if (command === 'api') {
        return JSON.stringify({ workflow_runs: [{ ...run, ...change }] })
      }
      downloads++
      const stage = args[args.indexOf('--dir') + 1]
      for (const [key, dir] of Object.entries(parts)) {
        const name = `prepared-${key}-interaction-candidate`
        if (args.includes(name)) {
          fs.cpSync(path.join(producer, dir), path.join(stage, name), {
            recursive: true,
          })
        }
      }
      modify(stage)
    }

  for (const change of [
    { event: 'pull_request' },
    { head_branch: 'topic' },
    { head_sha: candidate },
    { conclusion: 'failure' },
    { path: 'another-workflow.yml' },
    { head_repository: { full_name: 'fork/app' } },
  ]) {
    assert.equal(restore(consumer, tools, request(change)), false)
  }
  assert.equal(downloads, 0)
  assert.equal(
    restore(consumer, tools, () => {
      throw new Error('expired')
    }),
    false
  )
  assert.equal(
    restore(consumer, { ...tools, rust: 'different' }, request()),
    false
  )
  for (const file of [
    'wasm-interaction-candidate/kcl_wasm_lib_bg.wasm',
    'ts-rs-bindings-interaction-candidate/Settings.ts',
    'display-tessellation-interaction-candidate/display_tessellation_bg.wasm',
    'preview-reader-interaction-candidate/reader.wasm',
  ]) {
    const corrupt = request({}, (stage) =>
      fs.unlinkSync(path.join(stage, 'prepared-' + file))
    )
    assert.equal(restore(consumer, tools, corrupt), false)
  }
  for (const key of [
    'flags',
    'recipe',
    'platform',
    'sourceTree',
    'lockfiles',
  ]) {
    const changed = request({}, (stage) =>
      write(
        stage,
        'prepared-wasm-interaction-candidate/interaction-wasm-manifest.json',
        JSON.stringify({ ...manifest, [key]: 'changed' })
      )
    )
    assert.equal(restore(consumer, tools, changed), false)
  }
  for (const dir of Object.values(parts)) {
    assert.equal(fs.existsSync(path.join(consumer, dir)), false)
  }
  assert.equal(restore(consumer, tools, request()), true)
  assert.deepEqual(createWasmManifest(consumer, tools), manifest)
  assert.equal(fs.existsSync(path.join(consumer, '.vite')), false)

  const verify = () =>
    execFileSync(
      process.execPath,
      [require.resolve('./build-comparison.cjs'), 'verify-previews', '.'],
      { cwd: consumer, stdio: 'pipe' }
    )
  verify()
  for (const file of [
    'rust/display-tessellation/pkg/display_tessellation_bg.wasm',
    'public/preview-rhino/reader.mjs',
    'public/preview-rhino/reader.wasm',
  ]) {
    const target = path.join(consumer, file)
    const original = fs.readFileSync(target)
    fs.appendFileSync(target, 'changed after upload')
    assert.throws(verify, /Preview artifacts/, file)
    fs.writeFileSync(target, original)
  }
})
