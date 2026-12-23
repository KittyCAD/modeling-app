const { createHash } = require('node:crypto')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const LOCKFILES = ['package-lock.json', 'rust/Cargo.lock']
const WASM_MANIFEST = 'rust/kcl-wasm-lib/pkg/interaction-wasm-manifest.json'
const WASM_TOOLS = ['node', 'rust', 'wasmPack']

function git(root, ...args) {
  return execFileSync('git', ['-C', root, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex')
}

function requireEqual(actual, expected, label) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${label} does not match the comparison plan`)
  }
}

function requireToolVersion(label, version) {
  if (typeof version !== 'string' || !version.trim())
    throw new Error(`Missing or invalid ${label} version`)
}

function commit(root, ref) {
  const result = git(
    root,
    'rev-parse',
    '--verify',
    '--end-of-options',
    `${ref}^{commit}`
  )
  if (!/^[a-f0-9]{40}$/.test(result)) throw new Error('Invalid commit SHA')
  return result
}

function source(root, expected) {
  const sourceCommit = commit(root, 'HEAD')
  if (expected) requireEqual(sourceCommit, expected, 'Application commit')
  return { sourceCommit, sourceTree: git(root, 'rev-parse', 'HEAD^{tree}') }
}

function fileBytes(root, name) {
  const file = path.join(root, name)
  if (!fs.lstatSync(file).isFile())
    throw new Error(`Expected regular file: ${name}`)
  return fs.readFileSync(file)
}

function fileHash(root, name) {
  return sha256(fileBytes(root, name))
}

function committedHashes(root, names) {
  if (names.length === 0) {
    return {}
  }
  // Resolve only object IDs in one Git process. Hash the same bytes we record
  // in the manifest, including lockfiles too large for a subprocess pipe.
  const blobs = git(
    root,
    'rev-parse',
    ...names.map((name) => `HEAD:${name}`)
  ).split('\n')
  requireEqual(blobs.length, names.length, 'Committed file count')
  return Object.fromEntries(
    names.map((name, index) => {
      const contents = fileBytes(root, name)
      requireEqual(
        createHash('sha1')
          .update(`blob ${contents.length}\0`)
          .update(contents)
          .digest('hex'),
        blobs[index],
        `Committed file ${name}`
      )
      return [name, sha256(contents)]
    })
  )
}

function filesUnder(root, directory) {
  const files = []
  function visit(relative) {
    for (const entry of fs.readdirSync(path.join(root, relative), {
      withFileTypes: true,
    })) {
      const name = relative ? `${relative}/${entry.name}` : entry.name
      if (entry.isDirectory()) visit(name)
      else if (entry.isFile()) {
        files.push(name)
      } else throw new Error(`Unexpected non-regular build artifact: ${name}`)
    }
  }
  visit(directory)
  return files.sort()
}

function treeHash(root, directory) {
  const files = filesUnder(root, directory).map((name) => [
    name,
    fileHash(root, name),
  ])
  if (!files.length) throw new Error(`Empty build artifact: ${directory}`)
  return { files: files.length, sha256: sha256(JSON.stringify(files)) }
}

function writeJson(file, value) {
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`)
}

// The checkout determines the allowed files. A downloaded manifest must never
// choose paths to copy into a job that will later run application code.
function bundleFiles(root) {
  const bindings = git(
    root,
    'ls-files',
    '-z',
    '--',
    'rust/kcl-lib/expected-bindings/ts-rs'
  )
    .split('\0')
    .filter(Boolean)
    .map((name) => name.replace('expected-bindings/ts-rs/', 'bindings/'))
  if (!bindings.length) throw new Error('Missing committed TypeScript bindings')
  const wasmPack = (prefix) =>
    ['.js', '.d.ts', '_bg.wasm', '_bg.wasm.d.ts'].map(
      (suffix) => prefix + suffix
    )
  const files = [...wasmPack('rust/kcl-wasm-lib/pkg/kcl_wasm_lib'), ...bindings]
  if (fs.existsSync(path.join(root, 'rust/display-tessellation/Cargo.toml'))) {
    files.push(
      ...wasmPack('rust/display-tessellation/pkg/display_tessellation')
    )
  }
  if (fs.existsSync(path.join(root, 'tools/preview-3dm/build.sh'))) {
    files.push(
      'public/preview-rhino/reader.mjs',
      'public/preview-rhino/reader.wasm'
    )
  }
  return files.sort()
}

function wasmArtifacts(root, payload) {
  const files = bundleFiles(root)
  const bindings = 'rust/kcl-lib/bindings'
  requireEqual(
    filesUnder(payload, bindings),
    files.filter((name) => name.startsWith(bindings + '/')),
    'Wasm bindings'
  )
  return {
    files: files.length,
    sha256: sha256(
      JSON.stringify(files.map((name) => [name, fileHash(payload, name)]))
    ),
  }
}

/** Only optimized builds are published. The source and both lockfiles must
 * match the consumer's checkout even when a different workflow built the files.
 */
function createWasmManifest(root, tools) {
  const manifest = {
    schemaVersion: 2,
    optimized: true,
    ...source(root),
    lockfiles: committedHashes(root, LOCKFILES),
    artifacts: wasmArtifacts(root, root),
    tools,
  }
  writeJson(path.join(root, WASM_MANIFEST), manifest)
  return manifest
}

function verifyWasm(root, expected, payload = root) {
  const manifest = JSON.parse(
    fileBytes(payload, WASM_MANIFEST).toString('utf8')
  )
  requireEqual(manifest.schemaVersion, 2, 'Wasm manifest version')
  requireEqual(manifest.optimized, true, 'Wasm optimization')
  for (const tool of WASM_TOOLS)
    requireToolVersion(`Wasm ${tool}`, manifest.tools?.[tool])
  const actualSource = source(root, expected)
  requireEqual(
    manifest.sourceCommit,
    actualSource.sourceCommit,
    'Wasm source commit'
  )
  requireEqual(manifest.sourceTree, actualSource.sourceTree, 'Wasm source tree')
  requireEqual(
    manifest.lockfiles,
    committedHashes(root, LOCKFILES),
    'Wasm lockfiles'
  )
  requireEqual(
    manifest.artifacts,
    wasmArtifacts(root, payload),
    'Wasm artifacts'
  )
  return manifest
}

function restoreWasm(root, expected, payload) {
  const files = [...bundleFiles(root), WASM_MANIFEST].sort()
  requireEqual(filesUnder(payload, ''), files, 'Wasm bundle contents')
  verifyWasm(root, expected, payload)
  for (const name of files) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true })
    fs.copyFileSync(path.join(payload, name), path.join(root, name))
  }
}

if (require.main === module) {
  const [command, expected, payload] = process.argv.slice(2)
  const root = process.cwd()
  if (command === 'restore') {
    restoreWasm(root, expected, payload)
    console.log(`Reused verified optimized Wasm for ${expected}`)
  } else if (command === 'record') {
    source(root, expected)
    if (process.env.SKIP_WASM_OPT || process.env.VERCEL_ENV === 'preview') {
      throw new Error('Cannot publish unoptimized Wasm')
    }
    createWasmManifest(root, {
      node: process.version,
      rust: execFileSync('rustc', ['--version'], { encoding: 'utf8' }).trim(),
      wasmPack: execFileSync('wasm-pack', ['--version'], {
        encoding: 'utf8',
      }).trim(),
    })
  } else throw new Error('Unknown Wasm manifest command')
}

module.exports = {
  LOCKFILES,
  WASM_TOOLS,
  commit,
  committedHashes,
  fileHash,
  git,
  requireEqual,
  requireToolVersion,
  sha256,
  source,
  treeHash,
  writeJson,
  createWasmManifest,
  verifyWasm,
  restoreWasm,
}
