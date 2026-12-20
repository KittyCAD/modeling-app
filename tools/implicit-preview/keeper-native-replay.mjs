// Real KCL, private local workers and the same tool adapter as the browser replay.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { startLocalEngineKeeper } from './keeper-native-tool.mjs'

const repository = new URL('../../../', import.meta.url)
const ref = (name) => fileURLToPath(new URL(name, repository))
const [directory, repeat = '3'] = process.argv.slice(2)
assert(
  directory && /^[1-9][0-9]*$/.test(repeat),
  'Usage: keeper-native-replay.mjs OUTPUT [REPEATS]'
)
const root = resolve(directory)
const workload = process.env.KEEPER_WORKLOAD ?? 'all'
assert(['all', 'smoke', 'plates', 'complex', 'material'].includes(workload))
const adapter = process.env.KEEPER_ADAPTER ?? 'hardware'
assert(['hardware', 'software'].includes(adapter))
const engine = resolve(
  process.env.IMPLICIT_ENGINE ?? ref('engine/target/release/examples/implicit')
)
const gpu = resolve(
  process.env.IMPLICIT_SCREENSHOT ??
    ref('engine/tools/implicit-screenshot/target/release/implicit-screenshot')
)
const shader = ref(
  'modeling-app/src/clientSideScene/localRenderer/implicit/march.wgsl'
)
const fixturePath = (name) =>
  ref(`engine/assets/tests/api/kcl/implicit/${name}.kcl`)
const simple =
  (await readFile(fixturePath('01-plate'), 'utf8')) +
  '\nbody0 = extrude(profile, length = 12)\n'
const plateBounds = [
  [-40, -25, 0],
  [40, 25, 12],
]
const plate = (name, source, holes) => ({
  name,
  bounds: plateBounds,
  padding: 4,
  source,
  holes,
})
const hundred = await readFile(
  process.env.KEEPER_FIXTURE ??
    ref('implicit-results/phase-6b2a/100-1/main.kcl'),
  'utf8'
)
const one = hundred.slice(0, hundred.indexOf('sk1 = sketch'))
assert(hundred.includes('sk99 = sketch') && one.includes('body1 = subtract'))
const cases = [
  plate('extrusion', simple, 0),
  plate('one', one, 1),
  plate('hundred', hundred, 100),
]
const suite = {
  '02-tube': [
    [-15, -15, 0],
    [15, 15, 12],
  ],
  '04-slot': plateBounds,
  '05-rim': plateBounds,
  '05b-angled-bore': [
    [-40, -25, -6],
    [40, 25, 6],
  ],
  '05c-rolling-bore': [
    [-40, -25, -6],
    [40, 25, 6],
  ],
  '05c-skew-union': [
    [-36, -14, -58],
    [36, 14, 58],
  ],
  '05c-stopped-bore': [
    [-40, -25, -6],
    [40, 2, 6],
  ],
  '06-revolve-edge': [
    [2, -4, -4],
    [10, 8, 4],
  ],
  '06-field-material': [
    [0, 0, 0],
    [36, 8, 3],
  ],
}
const viewSets = [['top'], ['top', 'front', 'right', 'isometric']]
const resolution = 512
const digest = (source) => createHash('sha256').update(source).digest('hex')
const report = {
  scope:
    'Local Engine B-rep screenshots and Rust offscreen wgpu field screenshots',
  resolution,
  workload,
  pairedRepeats: Number(repeat),
  nativeDefault: true,
  fallbackCount: 0,
  rows: [],
}
await mkdir(root)
const evidence = () =>
  writeFile(`${root}/report.json`, JSON.stringify(report, null, 2) + '\n')

// Engine B-rep graphics renders while its socket is idle. Give each arm
// the machine for its whole block and pair equal revisions and view sets.
const includesSmoke = workload === 'all' || workload === 'smoke'
report.armOrder = includesSmoke
  ? ['native', 'hybrid', 'field']
  : ['native', 'field']
report.startup = {}

async function runArm(arm) {
  let pairedFrame
  const keeper = await startLocalEngineKeeper({
    engine,
    renderer: gpu,
    shader,
    mode: arm,
    adapter,
    size: resolution,
    frame: () => pairedFrame,
  })
  Object.assign(report.startup, keeper.startup)

  async function sample(fixture, source, views, mode, stage, pair) {
    const filename = `${fixture.name}-${views.length}-${mode}-${stage}-${pair}`
    pairedFrame =
      stage === 'auto-frame'
        ? undefined
        : {
            bounds: fixture.bounds,
            padding: fixture.padding,
          }
    const response = await keeper.execute({ source, snapshotViews: views })
    Object.assign(report.startup, keeper.startup)
    const { images, ...result } = response
    const row = {
      filename,
      fixture: fixture.name,
      mode,
      views,
      stage,
      pair,
      sourceSha256: digest(source),
      bounds: fixture.bounds,
      padding: fixture.padding,
      holes: fixture.holes,
      ...result,
      images: [],
    }
    report.rows.push(row)
    for (const { view, data, format, ...image } of images) {
      const file = `${filename}-${view}.${format}`
      await writeFile(`${root}/${file}`, Buffer.from(data, 'base64'))
      row.images.push({ view, file, ...image })
    }
    await evidence()
    console.log(filename, Math.round(row.elapsedMs), 'ms', row.error ?? '')
    return row
  }

  async function runPairedBlock(fixture, sets) {
    const { source, name, holes } = fixture
    const edited = holes
      ? source.replace('[-35, -22.5]', '[-34.55, -22.5]')
      : source
    if (holes) assert.notEqual(source, edited)
    await writeFile(`${root}/${name}-before.kcl`, source)
    await writeFile(`${root}/${name}-edited.kcl`, edited)
    for (const views of sets) {
      assert((await sample(fixture, source, views, arm, 'initial', 0)).ok)
      for (let pair = 1; pair <= Number(repeat); pair++)
        assert((await sample(fixture, edited, views, arm, 'warm', pair)).ok)
    }
    if (holes) {
      const bad = await sample(
        fixture,
        `${edited}\nbroken = doesNotExist()\n`,
        ['top'],
        arm,
        'failed-edit',
        0
      )
      assert(!bad.ok && !bad.images.length)
      assert((await sample(fixture, edited, ['top'], arm, 'recovery', 0)).ok)
    }
  }

  try {
    if (includesSmoke) {
      const execution = await sample(
        cases[0],
        cases[0].source,
        [],
        arm,
        'execute-only',
        0
      )
      assert(
        execution.ok && !execution.images.length && execution.engine.bytes === 0
      )
      assert(
        !keeper.startup.renderer,
        'Execution-only job initialized the renderer'
      )
    }
    if (arm !== 'hybrid') {
      if (includesSmoke) await runPairedBlock(cases[0], [viewSets[0]])
      if (workload === 'all' || workload === 'plates') {
        for (const fixture of cases.slice(1))
          await runPairedBlock(fixture, viewSets)
      }
    if (['all', 'complex', 'material'].includes(workload)) {
        for (const [name, bounds] of Object.entries(suite)) {
        if (workload === 'material' && name !== '06-field-material') continue
          const source = await readFile(fixturePath(name), 'utf8')
          const fixture = { name, source, bounds, padding: 5 }
          await writeFile(`${root}/${name}-before.kcl`, source)
          await sample(fixture, source, viewSets[1], arm, 'coverage', 0)
        }
      }
    }
    if (includesSmoke) {
      assert(
        (await sample(cases[0], cases[0].source, ['top'], arm, 'auto-frame', 0))
          .ok
      )
    }
  } finally {
    await keeper.close()
  }
}

try {
  for (const arm of report.armOrder) await runArm(arm)
  if (process.env.KEEPER_PYTHON) {
    const { stdout } = await promisify(execFile)(process.env.KEEPER_PYTHON, [
      ref('modeling-app/tools/implicit-preview/keeper-native-verify.py'),
      root,
    ])
    process.stdout.write(stdout)
  }
} catch (error) {
  report.failure = String(error)
  throw error
} finally {
  await evidence()
}
