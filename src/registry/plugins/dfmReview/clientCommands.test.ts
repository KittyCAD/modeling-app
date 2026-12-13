import { posix } from 'node:path'
import { signal } from '@preact/signals-core'
import type { KclManager } from '@src/lang/KclManager'
import { emptyExecState } from '@src/lang/wasm'
import { afterEach, expect, test, vi } from 'vitest'
import { createFruitLoopsClientCommands } from './clientCommands'
import { DFM_RUN_CHANNEL, type DfmRunResult } from './ipc'
import type * as Scene from './scene'
import { listBodyIds } from './scene'

const floor = '7b36425d-20ed-4b97-8cd7-c408b8f28ae3'
vi.mock('./scene', async (load) => ({
  ...(await load<typeof Scene>()),
  exportReviewBody: vi.fn(async () => 'c3ludGhldGlj'),
  listBodyIds: vi.fn(async () => ['body']),
  liveBodyChildren: vi.fn(async () => [floor]),
}))
vi.mock('@src/lib/fs-zds', async (load) => ({
  default: {
    ...(await load<{ default: object }>()).default,
    relative: (root: string, path: string) => posix.relative(root, path),
    sep: posix.sep,
  },
}))

afterEach(() => vi.unstubAllGlobals())

function pocketReport(depth: number, cutter?: number): DfmRunResult {
  const ratio = cutter === undefined ? undefined : depth / cutter
  return {
    ok: true,
    featureReport: {
      schema: 'fruit-loops.feature-report',
      schema_version: 1,
      faces: [{ id: 1 }],
      features: {
        pockets: {
          'pocket:1': { floor_face: 1, face_ids: [1], local_depth_mm: depth },
        },
      },
      coverage: { part_coverage: 'not_evaluated', unclassified_regions: [] },
    },
    dfmReport: {
      schema: 'fruit-loops.dfm-report',
      schema_version: 1,
      scenario_cutter_diameter_mm: cutter ?? null,
      findings: [
        {
          id: 'finding:1',
          rule: '32',
          status:
            ratio === undefined
              ? 'not_evaluated'
              : ratio > 4
                ? 'flagged'
                : 'pass',
          severity: ratio !== undefined && ratio > 4 ? 'warning' : undefined,
          message: 'Pocket depth compared to the selected cutter.',
          local_depth_mm: depth,
          pocket_floor_face: 1,
          minimum_cutter_diameter_mm: depth / 4,
          ...(cutter === undefined
            ? {}
            : { cutter_diameter_mm: cutter, ratio }),
          face_ids: [1],
        },
      ],
    },
    faceProvenance: {
      faces: [{ occt_face_id: 1, source_face_index: 0, uuid: floor }],
    },
  }
}

function setup(selectedBody?: string) {
  const execStateSignal = signal(emptyExecState())
  const editor = {
    path: '/example/main.kcl',
    code: 'floor = 7mm',
    execStateSignal,
    engineSceneGenerationSignal: signal(1),
    hasErrors: () => false,
    isExecutingSignal: signal(false),
    hasEditsSinceLastExecutionSignal: signal(false),
    engineCommandManager: { connection: {}, isReady: true },
    modelingState: {
      context: {
        selectionRanges: {
          graphSelections: selectedBody
            ? [{ entityRef: { type: 'solid3d', solid3d_id: selectedBody } }]
            : [],
          otherSelections: [],
        },
      },
    },
  }
  function edit() {
    editor.code = 'floor = 9mm'
    execStateSignal.value = emptyExecState()
    editor.engineSceneGenerationSignal.value += 1
  }
  const worker = vi.fn(async (_channel, request) =>
    pocketReport(
      editor.code === 'floor = 7mm' ? 7 : 5,
      request.cutterDiameterMm
    )
  )
  vi.stubGlobal('electron', { pluginIpc: { invoke: worker } })
  const [analyze, query, compare] = createFruitLoopsClientCommands({
    projectRoot: '/example',
    getEditor: () => editor as unknown as KclManager,
  })
  const request = new AbortController().signal
  return { analyze, query, compare, edit, worker, request }
}

test('caches by scene and cutter and reserves old reports for explicit comparison', async () => {
  const { analyze, query, compare, edit, worker, request } = setup()
  const args = { cutter_diameter_mm: 1.5 }
  const baseline = (await analyze.execute(args, request)) as {
    reports: { report_id: string; cached: boolean }[]
  }
  const oldId = baseline.reports[0].report_id
  await expect(analyze.execute(args, request)).resolves.toMatchObject({
    reports: [{ report_id: oldId, cached: true }],
  })
  expect(worker).toHaveBeenCalledTimes(1)
  await analyze.execute({ cutter_diameter_mm: 2 }, request)
  expect(worker).toHaveBeenLastCalledWith(
    DFM_RUN_CHANNEL,
    expect.objectContaining({ cutterDiameterMm: 2 })
  )

  await expect(
    query.execute(
      {
        report_id: oldId,
        kind: 'findings',
        id: 'finding:1',
        limit: 1,
      },
      request
    )
  ).resolves.toMatchObject({
    status: 'flagged',
    measurements: { local_depth_mm: 7, ratio: 7 / 1.5 },
    faces: [{ face_uuid: floor }],
  })
  edit()
  await expect(
    query.execute({ report_id: oldId, kind: 'findings' }, request)
  ).rejects.toThrow('model changed')
  const revised = (await analyze.execute(args, request)) as typeof baseline
  const revisedId = revised.reports[0].report_id
  expect(revisedId).not.toBe(oldId)
  expect(worker).toHaveBeenCalledTimes(3)
  await expect(
    compare.execute(
      {
        before_report_id: oldId,
        after_report_id: revisedId,
        rule_id: '32',
      },
      request
    )
  ).resolves.toMatchObject({
    rules: [
      {
        rule_id: '32',
        before: {
          statuses: { flagged: 1 },
          measurement_ranges: { local_depth_mm: { min: 7 } },
        },
        after: {
          statuses: { pass: 1 },
          measurement_ranges: { local_depth_mm: { min: 5 } },
        },
      },
    ],
  })
  worker.mockResolvedValueOnce(pocketReport(5, 2))
  await expect(
    analyze.execute({ cutter_diameter_mm: 3 }, request)
  ).rejects.toThrow('cutter diameter does not match')
})

test('discards a worker report if the model changes while it is running', async () => {
  const { analyze, edit, worker, request } = setup()
  worker.mockImplementationOnce(async () => {
    edit()
    return pocketReport(7, 1.5)
  })
  await expect(
    analyze.execute({ cutter_diameter_mm: 1.5 }, request)
  ).rejects.toThrow('model changed')
  await expect(
    analyze.execute({ cutter_diameter_mm: 1.5 }, request)
  ).resolves.toMatchObject({ reports: [{ cached: false }] })
})

test('uses the selected solid and returns one report per solid in project scope', async () => {
  const { analyze, query, worker, request } = setup('selected-body')
  vi.mocked(listBodyIds)
    .mockResolvedValueOnce(['body', 'selected-body'])
    .mockResolvedValueOnce(['body', 'selected-body'])
  const selected = (await analyze.execute({ scope: 'selected' }, request)) as {
    reports: { report_id: string }[]
  }
  expect(selected).toMatchObject({
    cutter_diameter_mm: null,
    reports: [{ body_id: 'selected-body', cached: false }],
  })
  const finding = await query.execute(
    {
      report_id: selected.reports[0].report_id,
      kind: 'findings',
      id: 'finding:1',
    },
    request
  )
  expect(finding).toMatchObject({
    status: 'not_evaluated',
    measurements: { local_depth_mm: 7, minimum_cutter_diameter_mm: 1.75 },
  })
  expect(finding).not.toHaveProperty('measurements.ratio')
  await expect(analyze.execute({}, request)).resolves.toMatchObject({
    reports: [
      { body_id: 'body', cached: false },
      { body_id: 'selected-body', cached: true },
    ],
  })
  expect(worker).toHaveBeenCalledTimes(2)
})
