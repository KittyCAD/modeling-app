import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createLocalKeeperTool } from './keeper-local-tool.mjs'

const base = { source: 'plate = code()', snapshotViews: ['top', 'front'] }
const success = ({ revision }) => ({
  revision,
  bytes: 1,
  nativeSolids: 0,
  payload: 'a',
})
const ordered = ({ revision, views }) => ({
  revision,
  images: views.map((view) => ({ view })),
})

test('native default and explicit field opt-in', async () => {
  const modes = []
  const worker = {
    run: async (request) => {
      modes.push(request.mode)
      return success(request)
    },
  }
  const normal = createLocalKeeperTool({ worker, render: ordered })
  assert.equal((await normal(base)).ok, true)
  await assert.rejects(
    () => normal({ ...base, mode: 'field' }),
    /explicit opt-in/
  )
  const experimental = createLocalKeeperTool({
    worker,
    render: ordered,
    allowField: true,
  })
  assert.equal((await experimental({ ...base, mode: 'field' })).ok, true)
  assert.deepEqual(modes, ['native', 'field'])
  await assert.rejects(
    () =>
      experimental({ ...base, mode: 'field', physicalProperties: ['volume'] }),
    /native provider for properties or exports/
  )
  assert.deepEqual(modes, ['native', 'field'])
})

test('failed field revision returns diagnostics and no prior images', async () => {
  let renders = 0
  const evaluate = createLocalKeeperTool({
    worker: {
      run: async (request) =>
        request.revision === 2
          ? {
              ...success(request),
              bytes: 0,
              error: { kind: 'execution', message: 'bad source' },
            }
          : success(request),
    },
    render: (request) => {
      renders++
      return ordered(request)
    },
    allowField: true,
  })
  await evaluate({ ...base, mode: 'field' })
  const failed = await evaluate({ ...base, mode: 'field' })
  assert.deepEqual(failed.error, { kind: 'execution', message: 'bad source' })
  assert.equal(failed.revision, 2)
  assert.deepEqual(failed.images, [])
  assert.equal(renders, 1)
})

test('native construction in a field response and out-of-order images are rejected', async () => {
  let rendered = false
  const leak = createLocalKeeperTool({
    worker: {
      run: async (request) => ({ ...success(request), nativeSolids: 1 }),
    },
    render: (request) => {
      rendered = true
      return ordered(request)
    },
    allowField: true,
  })
  await assert.rejects(
    () => leak({ ...base, mode: 'field' }),
    /Native solids built/
  )
  assert.equal(rendered, false)
  const wrongImage = createLocalKeeperTool({
    worker: { run: success },
    render: (request) => ({
      ...ordered(request),
      images: [{ view: 'front' }, { view: 'top' }],
    }),
  })
  await assert.rejects(
    () => wrongImage(base),
    /snapshot revision or view order/
  )
})
