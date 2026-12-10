import { signal } from '@preact/signals-core'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import type { EntityType, QueryEntityTypeWithPoint } from '@kittycad/lib'
import type { Selections } from '@src/machines/modelingSharedTypes'
import type { EngineSceneViewExtensionProps } from '@src/registry/contracts/engineScene'
import { afterEach, expect, test, vi } from 'vitest'
import { DfmReview } from './DfmReview'
import { DFM_CANCEL_CHANNEL, DFM_RUN_CHANNEL, type DfmRunResult } from './ipc'
import { parseReviewReports, reportFaceColors } from './reports'

const [floor, wall, neighboringFace] = [
  'a65c827b-5efb-4887-863c-bf396ed20d66',
  'd2af5f00-4db7-4c91-9bec-e811ae2de34a',
  '041fd797-d18c-4841-baea-31598b14d95a',
]
const children = [floor, wall, neighboringFace, 'edge-id']
const report: Extract<DfmRunResult, { ok: true }> = {
  ok: true,
  featureReport: {
    schema: 'fruit-loops.feature-report',
    schema_version: 1,
    faces: [{ id: 1 }, { id: 2 }, { id: 3 }],
    features: { pockets: { 'pocket:1': { floor_face: 1, face_ids: [1, 2] } } },
    coverage: { part_coverage: 'not_evaluated', unclassified_regions: [] },
  },
  dfmReport: {
    schema: 'fruit-loops.dfm-report',
    schema_version: 1,
    findings: [
      {
        id: 'finding:1',
        rule: '32',
        status: 'flagged',
        severity: 'error',
        message: 'Pocket exceeds tool reach.',
        face_ids: [1, 2],
      },
      {
        id: 'finding:2',
        rule: '35',
        status: 'not_evaluated',
        message: 'Tool context is missing.',
        face_ids: [1],
      },
    ],
  },
  faceProvenance: {
    faces: [
      { occt_face_id: 2, source_face_index: 1, uuid: wall },
      { occt_face_id: 1, source_face_index: 0, uuid: floor },
      { occt_face_id: 3, source_face_index: 2, uuid: neighboringFace },
    ],
  },
}

function renderReview(
  invoke: (channel: string, args: unknown) => Promise<unknown>
) {
  vi.stubGlobal('electron', { pluginIpc: { invoke } })
  const engine = new EventTarget()
  let observePick:
    | ((event: { data: QueryEntityTypeWithPoint }) => void)
    | undefined
  const selectionRanges: Selections = {
    graphSelections: [{ entityRef: { type: 'face', face_id: floor } }],
    otherSelections: [],
  }
  const model = {
    context: {
      selectionRanges,
    },
    matches: (state: string) => state === 'idle',
  }
  const selectionFilter = signal<EntityType[]>(['face', 'edge'])
  const isExecutingSignal = signal(false)
  const kclManager = {
    path: '/project/main.kcl',
    execStateSignal: signal({}),
    engineSceneGenerationSignal: signal(1),
    isExecutingSignal,
    hasEditsSinceLastExecutionSignal: signal(false),
    hasErrors: () => false,
    selectionFilter,
    setSelectionFilter: (filter: EntityType[]) =>
      (selectionFilter.value = filter),
    modelingState: model,
  }
  const modelingSend = vi.fn((event: { data: { selection: Selections } }) => {
    model.context.selectionRanges = event.data.selection
  })
  const sendSceneCommand = vi.fn(async ({ cmd }: { cmd: { type: string } }) => {
    const reply = (data: unknown) => ({
      success: true,
      resp: {
        type: 'modeling',
        data: { modeling_response: { type: cmd.type, data } },
      },
    })
    switch (cmd.type) {
      case 'scene_get_entity_ids':
        return reply({ entity_ids: [['body-a', 'body-b']] })
      case 'entity_get_parent_id':
        return reply({ entity_id: 'body-b' })
      case 'solid3d_get_body_type':
        return reply({ body_type: 'solid' })
      case 'export3d':
        return {
          success: true,
          resp: {
            type: 'export',
            data: { files: [{ name: 'body.3dm', contents: [1, 2, 3] }] },
          },
        }
      case 'entity_get_all_child_uuids':
        return reply({ entity_ids: children })
      default:
        return null
    }
  })
  Object.assign(model.context, {
    engineCommandManager: Object.assign(engine, {
      connection: {},
      isReady: true,
      sendSceneCommand,
      subscribeTo: ({ callback }: { callback: typeof observePick }) => {
        observePick = callback
        return () => {
          observePick = undefined
        }
      },
    }),
    kclManager,
    wasmInstance: {},
  })
  render(
    <DfmReview
      {...({
        modelingState: model,
        modelingSend,
        sketchSolveDimming: 0,
        setSketchSolveDimming: vi.fn(),
      } as unknown as EngineSceneViewExtensionProps)}
    />
  )
  return {
    engine,
    isExecutingSignal,
    kclManager,
    modelingSend,
    sendSceneCommand,
    pick: (faceId: string) => {
      act(() =>
        observePick?.({
          data: { reference: { type: 'face', face_id: faceId } },
        })
      )
    },
  }
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

test('exports the selected face parent and links report rows to live faces', async () => {
  const invoke = vi.fn().mockResolvedValue(report)
  const { kclManager, pick, modelingSend, sendSceneCommand } =
    renderReview(invoke)
  fireEvent.click(screen.getByRole('button', { name: 'DfM Review' }))
  await screen.findByRole('button', { name: /Pocket on face 1/ })
  expect(sendSceneCommand).toHaveBeenCalledWith(
    expect.objectContaining({
      cmd: {
        type: 'export3d',
        entity_ids: ['body-b'],
        format: {
          type: 'rhino',
          coords: {
            forward: { axis: 'y', direction: 'negative' },
            up: { axis: 'z', direction: 'positive' },
          },
          units: 'mm',
        },
      },
    })
  )
  expect(invoke).toHaveBeenCalledWith(
    DFM_RUN_CHANNEL,
    expect.objectContaining({ archive: 'AQID' })
  )

  fireEvent.click(screen.getByRole('tab', { name: 'DfM' }))
  const rule = screen.getByRole('button', { name: /Rule 32/ })
  fireEvent.click(rule)
  expect(modelingSend).toHaveBeenLastCalledWith({
    type: 'Set selection',
    data: {
      selectionType: 'completeSelection',
      selection: {
        otherSelections: [],
        graphSelections: [floor, wall].map((face_id) => ({
          entityRef: { type: 'face', face_id },
        })),
      },
    },
  })
  pick(neighboringFace)
  expect(rule.getAttribute('aria-pressed')).toBe('false')
  pick(floor)
  expect(rule.getAttribute('aria-pressed')).toBe('true')
  expect(
    screen.getByRole('combobox', { name: 'Reports for this face' })
  ).toBeVisible()
  expect(kclManager.selectionFilter.value).toEqual(['face'])

  const otherFilter: EntityType[] = ['edge']
  act(() => {
    kclManager.selectionFilter.value = otherFilter
  })
  fireEvent.click(screen.getByRole('button', { name: 'Close DfM Review' }))
  expect(kclManager.selectionFilter.value).toBe(otherFilter)
})

test('cancels and discards a late response when execution begins', async () => {
  const pending = Promise.withResolvers<DfmRunResult>()
  const invoke = vi.fn((channel: string) =>
    channel === DFM_RUN_CHANNEL ? pending.promise : Promise.resolve(undefined)
  )
  const { isExecutingSignal } = renderReview(invoke)
  fireEvent.click(screen.getByRole('button', { name: 'DfM Review' }))
  await waitFor(() => expect(invoke).toHaveBeenCalledTimes(1))
  act(() => {
    isExecutingSignal.value = true
  })
  expect(screen.getByRole('status')).toHaveTextContent(
    'Model changed. Run reports again.'
  )
  const request = invoke.mock.calls[0] as unknown as [
    string,
    { requestId: string },
  ]
  expect(invoke).toHaveBeenLastCalledWith(DFM_CANCEL_CHANNEL, {
    requestId: request[1].requestId,
  })

  await act(async () => pending.resolve(report))
  expect(screen.queryByRole('button', { name: /Pocket on face 1/ })).toBeNull()
  expect(screen.getByRole('status')).toHaveTextContent(
    'Model changed. Run reports again.'
  )
})

test('rejects an incorrect source index and colors a shared face by its highest priority', () => {
  expect(
    parseReviewReports(report, [wall, floor, neighboringFace])
  ).toBeInstanceOf(Error)
  const parsed = parseReviewReports(report, children)
  if (parsed instanceof Error) throw parsed
  expect(reportFaceColors(parsed.rows.dfm, undefined)).toEqual(
    new Map([
      [floor, '#D55E00'],
      [wall, '#D55E00'],
    ])
  )
  expect(reportFaceColors(parsed.rows.dfm, 'finding:2').get(floor)).toBe(
    '#F0E442'
  )
})
