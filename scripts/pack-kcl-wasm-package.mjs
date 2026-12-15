import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  appendFileSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { verifyPackage } from './verify-kcl-wasm-package.mjs'

const root = resolve(import.meta.dirname, '..')
const output = join(root, 'rust/target/kcl-wasm-package')
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'))

function run(cwd, command, ...args) {
  execFileSync(command, args, { cwd, stdio: 'inherit' })
}

function capture(cwd, command, ...args) {
  return execFileSync(command, args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'inherit'],
  }).trim()
}

function extractSource(temp, commit) {
  const source = join(temp, 'source')
  const archive = join(temp, 'source.tar')
  mkdirSync(source)
  run(root, 'git', 'archive', '--output', archive, commit)
  run(source, 'tar', '-xf', archive)
  rmSync(archive)

  // A local build can exercise packaging edits before they are committed.
  // The publisher must use the reviewed tools from the triggering commit.
  if (process.env.GITHUB_ACTIONS === 'true') {
    assert.equal(commit, process.env.GITHUB_SHA)
    const inputs = [
      'package.json',
      'package-lock.json',
      '.npmrc',
      'scripts/build-wasm.sh',
      'scripts/pack-kcl-wasm-package.mjs',
      'scripts/verify-kcl-wasm-package.mjs',
      'rust/kcl-wasm-lib/README.md',
      '.github/workflows/kcl-wasm-lib-build-publish.yml',
    ]
    for (const file of inputs) {
      assert.ok(
        readFileSync(join(root, file)).equals(readFileSync(join(source, file))),
        `Modified release input: ${file}`
      )
    }
    const pin = join(root, 'rust-toolchain.toml')
    if (existsSync(pin)) {
      assert.ok(
        readFileSync(pin).equals(
          readFileSync(join(source, 'rust/rust-toolchain.toml'))
        ),
        'Rust toolchain copy differs from the source pin'
      )
    }
  }
  return source
}

function typescriptCompiler(source) {
  const { packages } = readJson(join(source, 'package-lock.json'))
  for (const name of [
    'typescript',
    `@typescript/typescript-${process.platform}-${process.arch}`,
    'typescript-eslint-typescript',
  ]) {
    const location = `node_modules/${name}`
    const installed = readJson(join(root, location, 'package.json'))
    assert.equal(
      installed.version,
      packages[location].version,
      `Run npm ci to install the locked ${name}`
    )
  }
  const tsc = join(root, 'node_modules/typescript/bin/tsc')
  assert.equal(
    capture(root, process.execPath, tsc, '--version'),
    `Version ${packages['node_modules/typescript'].version}`
  )
  return tsc
}

export function build(source, pkg, commit) {
  const tsc = typescriptCompiler(source)
  const rust = join(source, 'rust')
  const pin = readFileSync(join(rust, 'rust-toolchain.toml'), 'utf8')
  const channel = pin.match(/^channel\s*=\s*"([^"]+)"/m)?.[1]
  assert.ok(channel, 'Missing Rust toolchain channel')
  process.env.RUSTUP_TOOLCHAIN = channel
  process.env.RUSTC = capture(rust, 'rustup', 'which', 'rustc')
  const compiler = capture(rust, process.env.RUSTC, '--version')
  assert.ok(
    compiler.startsWith(`rustc ${channel}.`) ||
      compiler.startsWith(`rustc ${channel} `),
    compiler
  )
  assert.equal(capture(rust, 'wasm-pack', '--version'), 'wasm-pack 0.13.1')
  console.log(`Building ${commit} with ${compiler}`)

  // Both binding generation and wasm-pack can update a stale lockfile before
  // the final Cargo build sees --locked.
  const lock = join(rust, 'Cargo.lock')
  const expected = execFileSync('git', ['show', `${commit}:rust/Cargo.lock`], {
    cwd: root,
  })
  function checkLock() {
    assert.ok(
      readFileSync(lock).equals(expected),
      'rust/Cargo.lock differs from the selected commit'
    )
  }
  checkLock()
  const metadata = JSON.parse(
    capture(rust, 'cargo', 'metadata', '--locked', '--format-version', '1')
  )
  checkLock()
  for (const entry of metadata.packages) {
    if (entry.source === null) {
      assert.ok(
        entry.manifest_path.startsWith(source + sep),
        `Unexpected local dependency: ${entry.manifest_path}`
      )
    }
  }
  const wasm = metadata.packages.find(
    (entry) =>
      metadata.workspace_members.includes(entry.id) &&
      entry.manifest_path === join(rust, 'kcl-wasm-lib/Cargo.toml')
  )
  assert.equal(wasm?.name, 'kcl-wasm-lib')
  run(source, 'npm', 'run', 'bindings:verify')
  checkLock()
  execFileSync(join(root, 'scripts/build-wasm.sh'), [source, pkg, commit], {
    cwd: source,
    stdio: 'inherit',
    env: { ...process.env, KCL_WASM_PUBLISH: '1' },
  })
  checkLock()
  return { version: wasm.version, tsc }
}

function assemble(temp, pkg, bindings, tsc, commit) {
  const manifest = join(pkg, 'package.json')
  const info = readJson(manifest)
  info.files.push('ts-rs')
  info.gitHead = commit
  writeFileSync(manifest, `${JSON.stringify(info, null, 2)}\n`)
  copyFileSync(
    join(root, 'rust/kcl-wasm-lib/README.md'),
    join(pkg, 'README.md')
  )
  const dest = join(pkg, 'ts-rs')
  cpSync(bindings, dest, { recursive: true })

  // Most bindings emit only an empty ES module. Keep the TypeScript files
  // intact and include JavaScript for the modules with runtime code.
  const outDir = join(temp, 'emit')
  const config = join(temp, 'emit.json')
  writeFileSync(
    config,
    JSON.stringify({
      compilerOptions: {
        rootDir: bindings,
        outDir,
        target: 'ESNext',
        module: 'ES2022',
        moduleResolution: 'bundler',
        types: [],
        strict: true,
        removeComments: true,
        noEmitOnError: true,
      },
      include: [`${bindings}/**/*.ts`],
    })
  )
  run(temp, process.execPath, tsc, '--project', config)
  for (const file of readdirSync(outDir, { recursive: true })) {
    if (!file.endsWith('.js')) {
      continue
    }
    const js = join(outDir, file)
    if (!/^(?:export\s*\{\s*\};?)?$/.test(readFileSync(js, 'utf8').trim())) {
      copyFileSync(js, join(dest, file))
    }
  }
  run(pkg, 'npm', 'pkg', 'fix')
}

async function pack(temp) {
  const commit = capture(root, 'git', 'rev-parse', 'HEAD^{commit}')
  const source = extractSource(temp, commit)
  const pkg = join(temp, 'pkg')
  const { version, tsc } = build(source, pkg, commit)
  const bindings = join(source, 'rust/kcl-lib/expected-bindings/ts-rs')
  assemble(temp, pkg, bindings, tsc, commit)
  const [info] = JSON.parse(
    capture(pkg, 'npm', 'pack', '--json', '--pack-destination', temp)
  )
  const archive = join(temp, info.filename)
  const digest = createHash('sha512').update(readFileSync(archive)).digest()
  assert.equal(info.integrity, `sha512-${digest.toString('base64')}`)
  await verifyPackage({
    archive,
    pkg,
    bindings,
    commit,
    version,
    tsc,
    integrity: info.integrity,
  })
  mkdirSync(output, { recursive: true })
  const file = join(mkdtempSync(join(output, 'verified-')), info.filename)
  copyFileSync(archive, file)
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      `archive=${file}\nsha512=${digest.toString('hex')}\n`
    )
  }
  console.log(`Verified ${info.entryCount} files in ${file}\n${info.integrity}`)
}

if (import.meta.main) {
  const temp = mkdtempSync(join(realpathSync(tmpdir()), 'kcl-pack-'))
  try {
    await pack(temp)
  } finally {
    rmSync(temp, { force: true, recursive: true })
  }
}
