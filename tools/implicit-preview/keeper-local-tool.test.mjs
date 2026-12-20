import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createLocalKeeperTool } from './keeper-local-tool.mjs'

const base = { source: 'plate = code()', snapshotViews: ['top', 'front'] }
const success = ({ revision, snapshot }) => ({
  revision,
  bytes: snapshot ? 1 : 0,
  nativeSolids: 0,
  payload: snapshot ? 'a' : undefined,
})
const ordered = ({ revision, views }) => ({
  revision,
  images: views.map((view) => ({ view })),
})

test('native is the default and construction fixes the backend choice', async () => {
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
    /execution mode is fixed/
  )
  const experimental = createLocalKeeperTool({
    worker,
    render: ordered,
    mode: 'field',
  })
  assert.equal((await experimental(base)).ok, true)
  const hybrid = createLocalKeeperTool({
    worker,
    render: ordered,
    mode: 'hybrid',
  })
  assert.equal((await hybrid(base)).ok, true)
  await assert.rejects(
    () => experimental({ ...base, physicalProperties: ['volume'] }),
    /native provider for properties or exports/
  )
  assert.deepEqual(modes, ['native', 'field', 'hybrid'])
})

test('execution only skips both snapshot generation and rendering', async () => {
  const worker = {
    async run(request) {
      assert.equal(request.snapshot, false)
      assert.deepEqual(request.views, [])
      return success(request)
    },
  }
  const execute = createLocalKeeperTool({
    mode: 'field',
    worker,
    render: () => assert.fail('Should not invoke the renderer'),
  })
  const result = await execute({ source: base.source })
  assert.equal(result.ok, true)
  assert.equal(result.engine.bytes, 0)
  assert.deepEqual(result.images, [])

  const unsolicited = createLocalKeeperTool({
    worker: {
      run: (request) => success({ ...request, snapshot: true }),
    },
  })
  await assert.rejects(
    () => unsolicited({ source: base.source }),
    /returned a snapshot/
  )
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
    mode: 'field',
  })
  await evaluate(base)
  const failed = await evaluate(base)
  assert.deepEqual(failed.error, { kind: 'execution', message: 'bad source' })
  assert.equal(failed.revision, 2)
  assert.deepEqual(failed.images, [])
  assert.equal(renders, 1)
})

test('native construction in a field response and out-of-order images are rejected', async () => {
  const leak = createLocalKeeperTool({
    worker: {
      run: async (request) => ({ ...success(request), nativeSolids: 1 }),
    },
    render: () => assert.fail('Should not invoke the renderer'),
    mode: 'field',
  })
  await assert.rejects(() => leak(base), /Native solids built/)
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

test('a typed renderer refusal returns diagnostics and no image', async () => {
  const evaluate = createLocalKeeperTool({
    worker: { run: success },
    render: ({ revision }) => ({
      revision,
      error: { kind: 'render', message: 'unsupported snapshot' },
      images: [],
    }),
    mode: 'field',
  })
  const refused = await evaluate(base)
  assert.equal(refused.ok, false)
  assert.deepEqual(refused.images, [])
  assert.equal(refused.error.kind, 'render')
})
