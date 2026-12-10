import { signal } from '@preact/signals-core'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import type {
  BodyType,
  EntityType,
  QueryEntityTypeWithPoint,
  WebSocketRequest,
} from '@kittycad/lib'
import type { Artifact, ArtifactGraph } from '@src/lang/wasm'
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
        local_depth_mm: 12,
        cutter_diameter_mm: 2,
        ratio: 6,
        minimum_cutter_diameter_mm: 3,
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
  invoke: (channel: string, args: unknown) => Promise<unknown>,
  {
    graphSelections = [{ entityRef: { type: 'face', face_id: floor } }],
    artifactGraph = new Map(),
    bodies = { 'body-a': 'solid', 'body-b': 'solid' },
  }: {
    graphSelections?: Selections['graphSelections']
    artifactGraph?: ArtifactGraph
    bodies?: Record<string, BodyType>
  } = {}
) {
  vi.stubGlobal('electron', { pluginIpc: { invoke } })
  let observePick:
    | ((event: { data: QueryEntityTypeWithPoint }) => void)
    | undefined
  const selectionRanges: Selections = {
    graphSelections,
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
    execStateSignal: signal({ artifactGraph }),
    engineSceneGenerationSignal: signal(1),
    isExecutingSignal,
    hasEditsSinceLastExecutionSignal: signal(false),
    hasErrors: () => false,
    sceneInfra: { localRenderer: { setFaceColors: vi.fn() } },
    selectionFilter,
    setSelectionFilter: (filter: EntityType[]) =>
      (selectionFilter.value = filter),
    modelingState: model,
  }
  const modelingSend = vi.fn((event: { data: { selection: Selections } }) => {
    model.context.selectionRanges = event.data.selection
  })
  const responseMap: Record<string, unknown> = { 'another-request': {} }
  const sendSceneCommand = vi.fn(async (request: WebSocketRequest) => {
    if (request.type === 'modeling_cmd_batch_req') {
      const responses = Object.fromEntries(
        request.requests.map(({ cmd, cmd_id }) => {
          if (cmd.type !== 'solid3d_get_body_type')
            throw new Error('Expected a body type query')
          return [
            cmd_id,
            {
              response: {
                type: cmd.type,
                data: { body_type: bodies[cmd.object_id] },
              },
            },
          ]
        })
      )
      return {
        success: true,
        resp: { type: 'modeling_batch', data: { responses } },
      }
    }
    if (request.type !== 'modeling_cmd_req') return null
    const command: string = request.cmd.type
    const reply = (data: unknown) => ({
      success: true,
      resp: {
        type: 'modeling',
        data: { modeling_response: { type: command, data } },
      },
    })
    switch (command) {
      case 'scene_get_entity_ids':
        return reply({ entity_ids: [Object.keys(bodies)] })
      case 'entity_get_parent_id':
        return reply({ entity_id: 'body-b' })
      case 'export3d': {
        const resp = {
          type: 'export',
          data: { files: [{ name: 'body.3dm', contents: [1, 2, 3] }] },
        }
        responseMap[request.cmd_id] = resp
        return { success: true, resp }
      }
      case 'entity_get_all_child_uuids':
        return reply({ entity_ids: children })
      default:
        return null
    }
  })
  const engine = Object.assign(new EventTarget(), {
    connection: {},
    isReady: true,
    sendSceneCommand,
    responseMap,
    subscribeTo: ({ callback }: { callback: typeof observePick }) => {
      observePick = callback
      return () => {
        observePick = undefined
      }
    },
  })
  Object.assign(model.context, {
    engineCommandManager: engine,
    kclManager,
    wasmInstance: {},
  })
  const pane = (
    <DfmReview
      {...({
        modelingState: model,
        modelingSend,
        sketchSolveDimming: 0,
        setSketchSolveDimming: vi.fn(),
      } as unknown as EngineSceneViewExtensionProps)}
    />
  )
  const { rerender } = render(pane)
  return {
    engine,
    isExecutingSignal,
    kclManager,
    modelingSend,
    sendSceneCommand,
    responseMap,
    unmountPane: () => rerender(null),
    remountPane: () => rerender(pane),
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
  const { kclManager, pick, modelingSend, responseMap, sendSceneCommand } =
    renderReview(invoke)
  fireEvent.click(screen.getByRole('button', { name: 'DfM Review' }))
  await screen.findByRole('button', { name: /Pocket on face 1/ })
  const setFaceColors = kclManager.sceneInfra.localRenderer.setFaceColors
  expect(setFaceColors).toHaveBeenLastCalledWith(
    new Map([
      [floor, '#009E73'],
      [wall, '#009E73'],
    ])
  )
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
  expect(responseMap).toEqual({ 'another-request': {} })

  fireEvent.click(screen.getByRole('tab', { name: 'DfM' }))
  const rule = screen.getByRole('button', {
    name: /Rule 32 · Pocket depth-to-cutter ratio/,
  })
  expect(rule).toHaveTextContent('Local depth 12 mm')
  expect(rule).toHaveTextContent('Cutter diameter 2 mm')
  expect(rule).toHaveTextContent('Measured ratio 6×')
  expect(rule).toHaveTextContent('Diameter for ≤4:1 3 mm')
  fireEvent.click(rule)
  expect(setFaceColors).toHaveBeenLastCalledWith(
    new Map([
      [floor, '#F0E442'],
      [wall, '#F0E442'],
    ])
  )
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
  act(() => {
    kclManager.hasEditsSinceLastExecutionSignal.value = true
  })
  expect(setFaceColors).toHaveBeenLastCalledWith(new Map())
  expect(screen.queryByRole('button', { name: /Rule 32/ })).toBeNull()

  fireEvent.click(screen.getByRole('button', { name: 'Close DfM Review' }))
  expect(kclManager.selectionFilter.value).toBe(otherFilter)
})

test('automatically reviews the only solid body when a sheet is present', async () => {
  const { sendSceneCommand } = renderReview(vi.fn().mockResolvedValue(report), {
    graphSelections: [],
    bodies: { sheet: 'surface', 'body-b': 'solid' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'DfM Review' }))
  await screen.findByRole('button', { name: /Pocket on face 1/ })
  expect(screen.getAllByRole('option')).toHaveLength(2)
  expect(screen.getByRole('combobox', { name: 'Body' })).toHaveValue('body-b')
  expect(sendSceneCommand).toHaveBeenCalledWith(
    expect.objectContaining({
      cmd: expect.objectContaining({
        type: 'export3d',
        entity_ids: ['body-b'],
      }),
    })
  )
})

test('reopens both reports for the only solid and keeps report faces selectable', async () => {
  const invoke = vi.fn().mockResolvedValue(report)
  const { modelingSend, pick, sendSceneCommand } = renderReview(invoke, {
    graphSelections: [],
    bodies: { 'body-b': 'solid' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'DfM Review' }))
  await screen.findByRole('button', { name: /Pocket on face 1/ })
  const sceneCommandCount = sendSceneCommand.mock.calls.length

  fireEvent.click(screen.getByRole('button', { name: 'Close DfM Review' }))
  fireEvent.click(screen.getByRole('button', { name: 'DfM Review' }))
  const pocket = await screen.findByRole('button', { name: /Pocket on face 1/ })
  fireEvent.click(pocket)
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
  fireEvent.click(screen.getByRole('tab', { name: 'DfM' }))
  const rule = screen.getByRole('button', { name: /Rule 32/ })
  pick(floor)
  expect(rule).toHaveAttribute('aria-pressed', 'true')
  expect(sendSceneCommand).toHaveBeenCalledTimes(sceneCommandCount)
  expect(invoke).toHaveBeenCalledTimes(1)
})

test('reuses reports after remounting on the same engine connection', async () => {
  const invoke = vi.fn().mockResolvedValue(report)
  const { engine, remountPane, sendSceneCommand, unmountPane } = renderReview(
    invoke,
    { graphSelections: [], bodies: { 'body-b': 'solid' } }
  )
  fireEvent.click(screen.getByRole('button', { name: 'DfM Review' }))
  await screen.findByRole('button', { name: /Pocket on face 1/ })
  const sceneCommandCount = sendSceneCommand.mock.calls.length

  unmountPane()
  remountPane()
  fireEvent.click(screen.getByRole('button', { name: 'DfM Review' }))
  await screen.findByRole('button', { name: /Pocket on face 1/ })
  expect(sendSceneCommand).toHaveBeenCalledTimes(sceneCommandCount)
  expect(invoke).toHaveBeenCalledTimes(1)

  unmountPane()
  engine.connection = {}
  remountPane()
  fireEvent.click(screen.getByRole('button', { name: 'DfM Review' }))
  await screen.findByRole('button', { name: /Pocket on face 1/ })
  expect(invoke).toHaveBeenCalledTimes(2)
  expect(invoke).toHaveBeenNthCalledWith(
    2,
    DFM_RUN_CHANNEL,
    expect.objectContaining({ archive: 'AQID' })
  )
})

test('requires a body choice when reopening with multiple bodies selected', async () => {
  const invoke = vi.fn().mockResolvedValue(report)
  const { modelingSend, sendSceneCommand } = renderReview(invoke)
  fireEvent.click(screen.getByRole('button', { name: 'DfM Review' }))
  await screen.findByRole('button', { name: /Pocket on face 1/ })
  expect(screen.getByRole('combobox', { name: 'Body' })).toHaveValue('body-b')
  fireEvent.click(screen.getByRole('button', { name: 'Close DfM Review' }))

  modelingSend({
    data: { selection: { graphSelections: [], otherSelections: [] } },
  })
  fireEvent.click(screen.getByRole('button', { name: 'DfM Review' }))
  await screen.findByRole('button', { name: /Pocket on face 1/ })
  expect(screen.getByRole('combobox', { name: 'Body' })).toHaveValue('body-b')
  expect(invoke).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: 'Close DfM Review' }))

  modelingSend({
    data: {
      selection: {
        graphSelections: ['body-a', 'body-b'].map((solid3d_id) => ({
          entityRef: { type: 'solid3d', solid3d_id },
        })),
        otherSelections: [],
      },
    },
  })
  fireEvent.click(screen.getByRole('button', { name: 'DfM Review' }))
  await screen.findByText('Select a body to run reports.')
  expect(invoke).toHaveBeenCalledTimes(1)

  fireEvent.change(screen.getByRole('combobox', { name: 'Body' }), {
    target: { value: 'body-a' },
  })
  await screen.findByRole('button', { name: /Pocket on face 1/ })
  expect(invoke).toHaveBeenCalledTimes(2)
  expect(sendSceneCommand).toHaveBeenCalledWith(
    expect.objectContaining({
      cmd: expect.objectContaining({
        type: 'export3d',
        entity_ids: ['body-a'],
      }),
    })
  )
})

test('refreshing displayed reports runs the worker again', async () => {
  const invoke = vi.fn().mockResolvedValue(report)
  renderReview(invoke, { graphSelections: [], bodies: { 'body-b': 'solid' } })
  fireEvent.click(screen.getByRole('button', { name: 'DfM Review' }))
  await screen.findByRole('button', { name: /Pocket on face 1/ })

  fireEvent.click(screen.getByRole('button', { name: 'Refresh reports' }))
  await screen.findByRole('button', { name: /Pocket on face 1/ })
  expect(invoke).toHaveBeenCalledTimes(2)
  expect(invoke).toHaveBeenNthCalledWith(
    2,
    DFM_RUN_CHANNEL,
    expect.objectContaining({ archive: 'AQID' })
  )
})

test('runs reports again after execution while the pane is closed', async () => {
  const invoke = vi.fn().mockResolvedValue(report)
  const { isExecutingSignal } = renderReview(invoke, {
    graphSelections: [],
    bodies: { 'body-b': 'solid' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'DfM Review' }))
  await screen.findByRole('button', { name: /Pocket on face 1/ })
  fireEvent.click(screen.getByRole('button', { name: 'Close DfM Review' }))

  act(() => {
    isExecutingSignal.value = true
  })
  act(() => {
    isExecutingSignal.value = false
  })
  fireEvent.click(screen.getByRole('button', { name: 'DfM Review' }))
  await screen.findByRole('button', { name: /Pocket on face 1/ })
  expect(invoke).toHaveBeenCalledTimes(2)
  expect(invoke).toHaveBeenNthCalledWith(
    2,
    DFM_RUN_CHANNEL,
    expect.objectContaining({ archive: 'AQID' })
  )
})

test('resolves a selected Bodies pane sweep to its live root', async () => {
  const codeRef = {
    range: [0, 0, 0] as [number, number, number],
    nodePath: { steps: [] },
    pathToNode: [],
  }
  const sweep: Artifact = {
    type: 'sweep',
    id: 'extrude-b',
    subType: 'extrusion',
    pathId: 'body-b',
    surfaceIds: [],
    edgeIds: [],
    method: 'new',
    trajectoryId: null,
    consumed: false,
    codeRef,
  }
  const path: Artifact = {
    type: 'path',
    id: 'body-b',
    subType: 'sketch',
    planeId: 'plane',
    segIds: [],
    trajectorySweepId: null,
    consumed: true,
    sweepId: 'extrude-b',
    codeRef,
  }
  const { sendSceneCommand } = renderReview(vi.fn().mockResolvedValue(report), {
    graphSelections: [
      { entityRef: { type: 'solid3d', solid3d_id: sweep.id }, codeRef },
    ],
    artifactGraph: new Map<string, Artifact>([
      [sweep.id, sweep],
      [path.id, path],
    ]),
  })
  fireEvent.click(screen.getByRole('button', { name: 'DfM Review' }))
  await screen.findByRole('button', { name: /Pocket on face 1/ })
  expect(sendSceneCommand).toHaveBeenCalledWith(
    expect.objectContaining({
      cmd: expect.objectContaining({
        type: 'export3d',
        entity_ids: ['body-b'],
      }),
    })
  )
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
