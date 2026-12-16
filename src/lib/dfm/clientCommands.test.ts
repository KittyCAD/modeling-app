import { posix } from 'node:path'
import { signal } from '@preact/signals-core'
import { test, expect, vi } from 'vitest'
import { createDfmCommands } from '@src/lib/dfm/clientCommands'
import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'
import type { ModelingViewContext } from '@src/lib/kcl/registry/contract'
import { ClientCommandError } from '@src/lib/zookeeper/clientCommands'
import { parseReviewReports } from '@src/lib/dfm/reports'
import { bindDfmSource } from '@src/lib/dfm/source'

vi.mock('@src/lib/dfm/source', () => ({ bindDfmSource: vi.fn() }))
vi.mock('@src/lib/fs-zds', () => ({ default: posix }))

test('analyzes on demand without a DfM pane and compares an earlier report only with a live result', async () => {
  const group = {
    editor: { src: signal('/project/main.kcl'), contents: signal('depth = 7') },
  } as unknown as EditorAreaGroup
  const result = { artifactGraph: new Map(), filenames: [] }
  const state = signal({ result })
  const view = {
    session: {
      resource: signal({
        isConnected: () => true,
        selection: { model: signal({}) },
      }),
    },
    viewExecution: { state },
  } as unknown as ModelingViewContext
  const session = new AbortController()
  let token = 'synthetic'
  const commands = createDfmCommands({
    root: '/project',
    signal: session.signal,
    active: () => group,
    view: () => view,
    token: () => token,
    baseUrl: () => 'https://api.test',
  })
  let depth = 7
  let ids = ['original']
  const run = vi.fn(async () => undefined)
  vi.mocked(bindDfmSource).mockImplementation(() => {
    const report = parseReviewReports(
      {
        schema: 'fruit-loops.feature-report',
        schema_version: 1,
        faces: [{ id: 1 }],
        features: {
          pockets: {
            'pocket:1': { floor_face: 1, face_ids: [1], local_depth_mm: depth },
          },
        },
        coverage: { part_coverage: 'complete', unclassified_regions: [] },
      },
      {
        schema: 'fruit-loops.dfm-report',
        schema_version: 1,
        findings: [
          {
            id: 'finding:1',
            rule: '32',
            status: depth > 6 ? 'flagged' : 'pass',
            message: 'cutter',
            local_depth_mm: depth,
            face_ids: [1],
          },
        ],
      },
      new Map([[1, 'floor']])
    )
    if (report instanceof Error) throw report
    return () => ({
      review: run,
      focus: vi.fn(),
      clearFocus: vi.fn(),
      cachedReview: () =>
        ids.map((id) =>
          id === 'failed'
            ? {
                id,
                name: id,
                state: 'failed' as const,
                message: 'Export failed',
              }
            : { id, name: id, state: 'complete' as const, report }
        ),
    })
  })
  const call = (id: string, args: Record<string, unknown>) =>
    commands.execute({ command_id: 'fruit_loops.' + id, arguments: args })
  expect(await call('analyze', { cutter_diameter_mm: -2 })).toBeInstanceOf(
    ClientCommandError
  )
  expect(run).not.toHaveBeenCalled()
  const analyze = async () => {
    const response = await call('analyze', { cutter_diameter_mm: 1.5 })
    expect(response).toMatchObject({
      reports: ids.map((id) =>
        id === 'failed'
          ? { error: 'Export failed' }
          : { feature_count: 1, finding_count: 1 }
      ),
    })
    if (response instanceof Error || !('reports' in response))
      throw new Error('missing reports')
    const [body] = response.reports
    if (!('report_id' in body)) throw new Error('missing report')
    return body.report_id
  }
  const before = await analyze()
  const query = { report_id: before, kind: 'features', id: 'pocket:1' }
  expect(await call('query', query)).toMatchObject({
    measurements: { local_depth_mm: 7 },
    faces: [{ face_uuid: 'floor' }],
  })
  depth = 5
  ids = ['revised']
  state.value = { result }
  expect(await call('query', query)).toBeInstanceOf(ClientCommandError)
  const after = await analyze()
  expect(run).toHaveBeenCalledTimes(2)
  const compare = {
    before_report_id: before,
    after_report_id: after,
    rule_id: '32',
  }
  expect(await call('compare', compare)).toMatchObject({
    rules: [
      {
        before: { statuses: { flagged: 1 } },
        after: { statuses: { pass: 1 } },
      },
    ],
  })
  token = 'changed'
  expect(await call('query', { ...query, report_id: after })).toBeInstanceOf(
    ClientCommandError
  )
  const fresh = await analyze()
  expect(
    await call('compare', { ...compare, after_report_id: fresh })
  ).toBeInstanceOf(ClientCommandError)
  ids = ['revised', 'second']
  const multiple = await analyze()
  const pair = { before_report_id: fresh, after_report_id: multiple }
  expect(await call('compare', pair)).toBeInstanceOf(ClientCommandError)
  expect(await call('compare', { ...pair, scope: 'all' })).toMatchObject({
    scope: 'all',
    before_solid_count: 1,
    after_solid_count: 2,
    rules: [{ after: { statuses: { pass: 2 } } }],
  })
  ids = ['revised', 'failed']
  const partial = await analyze()
  expect(
    await call('compare', {
      scope: 'all',
      before_report_id: multiple,
      after_report_id: partial,
    })
  ).toMatchObject({ message: expect.stringContaining('All solids') })
  const waiting = Promise.withResolvers<undefined>()
  run.mockReturnValueOnce(waiting.promise)
  const pending = call('analyze', {})
  token = 'another'
  await call('query', query)
  token = 'changed'
  waiting.resolve(undefined)
  expect(await pending).toBeInstanceOf(ClientCommandError)
  session.abort()
  expect(await call('compare', compare)).toBeInstanceOf(ClientCommandError)
})
