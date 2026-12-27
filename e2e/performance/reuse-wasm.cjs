const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { source, wasmManifest, wasmTools } = require('./build-comparison.cjs')
const { deepStrictEqual } = require('node:assert')

const workflow = 'interaction-performance-regression.yml'

function gh(...args) {
  return execFileSync('gh', args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 20_000,
    killSignal: 'SIGKILL',
  })
}

// A previous main candidate can be today's base. Never source artifacts from a PR,
// a different workflow, or a run whose comparison failed or is still in flight.
function download(root, stage, request) {
  const { sourceCommit } = source(root)
  const repo = process.env.GITHUB_REPOSITORY ?? 'KittyCAD/modeling-app'
  const {
    workflow_runs: [run],
  } = JSON.parse(
    request(
      'api',
      `repos/${repo}/actions/workflows/${workflow}/runs?event=push&branch=main&status=success&head_sha=${sourceCommit}&per_page=1`
    )
  )
  if (
    !run ||
    run.event !== 'push' ||
    run.head_branch !== 'main' ||
    run.head_sha !== sourceCommit ||
    run.conclusion !== 'success' ||
    run.path !== `.github/workflows/${workflow}` ||
    run.head_repository?.full_name !== repo ||
    !Number.isSafeInteger(run.id)
  ) {
    return
  }

  const dirs = {
    wasm: 'rust/kcl-wasm-lib/pkg',
    'ts-rs-bindings': 'rust/kcl-lib/bindings',
  }
  if (fs.existsSync(path.join(root, 'rust/display-tessellation/Cargo.toml'))) {
    dirs['display-tessellation'] = 'rust/display-tessellation/pkg'
  }
  if (fs.existsSync(path.join(root, 'tools/preview-3dm/build.sh'))) {
    dirs['preview-reader'] = 'public/preview-rhino'
  }
  const name = (key) => `prepared-${key}-interaction-candidate`
  request(
    'run',
    'download',
    String(run.id),
    '--repo',
    repo,
    '--dir',
    stage,
    ...Object.keys(dirs).flatMap((key) => ['--name', name(key)])
  )
  for (const [key, dir] of Object.entries(dirs)) {
    const destination = path.join(stage, dir)
    fs.mkdirSync(path.dirname(destination), { recursive: true })
    fs.renameSync(path.join(stage, name(key)), destination)
  }
  return run.id
}

function restore(root, tools, request = gh) {
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'interaction-wasm-'))
  try {
    let id
    let original
    try {
      id = download(root, stage, request)
      if (!id) {
        console.log('No successful main push for this base. Building locally.')
        return false
      }
      original = JSON.parse(
        fs.readFileSync(
          path.join(
            stage,
            'rust/kcl-wasm-lib/pkg/interaction-wasm-manifest.json'
          ),
          'utf8'
        )
      )
      deepStrictEqual(original, wasmManifest(root, tools, stage))
    } catch (error) {
      console.log(
        `::warning::Base Wasm from ${id ?? 'artifact lookup'} unavailable or invalid (${error.name}). Building locally.`
      )
      return false
    }

    // Only promote the verified build outputs. A partial copy must fail the job.
    for (const file of fs.globSync(
      [
        'rust/kcl-wasm-lib/pkg/kcl_wasm_lib*',
        'rust/kcl-lib/bindings',
        'rust/display-tessellation/pkg/display_tessellation*',
        'public/preview-rhino/reader.{mjs,wasm}',
      ],
      { cwd: stage }
    )) {
      fs.cpSync(path.join(stage, file), path.join(root, file), {
        recursive: true,
      })
    }
    deepStrictEqual(original, wasmManifest(root, tools))
    console.log(`Reused verified base Wasm from main run ${id}`)
    return true
  } finally {
    fs.rmSync(stage, { recursive: true, force: true })
  }
}

if (require.main === module) {
  const hit = restore('.', wasmTools())
  fs.appendFileSync(process.env.GITHUB_OUTPUT, `hit=${hit}\n`)
}
module.exports = { restore }
