import { signal } from '@preact/signals-core'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type {
  BodyType,
  EntityType,
  QueryEntityTypeWithPoint,
  WebSocketRequest,
} from '@kittycad/lib'
import type { Artifact, ArtifactGraph } from '@src/lang/wasm'
import type { KclManager } from '@src/lang/KclManager'
import type {
  CamDfmReview,
  CamDfmSelection,
  CamFeatureRequest,
  CamRun,
} from '@src/lib/cam/types'
import type { DfmFeatureRequest } from '@src/lib/dfm/featureSelection'
import { EngineConnectionManagerEvents } from '@src/lib/engineConnection/utils'
import type { Selections } from '@src/machines/modelingSharedTypes'
import { createDfmCommands } from '@src/lib/zookeeper/dfmCommands'
import type { EngineSceneViewExtensionProps } from '@src/registry/contracts/engineScene'
import { afterEach, expect, test, vi } from 'vitest'
import { DfmReview } from './DfmReview'
import { DFM_CANCEL_CHANNEL, DFM_RUN_CHANNEL, type DfmRunResult } from './ipc'
import { dfmFaceColors, parseReviewReports } from './reports'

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
      {
        id: 'finding:3',
        rule: '35',
        status: 'not_evaluated',
        message: 'Tool context is missing.',
        thickness_mm: 2,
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
    engineInitiallyReady = true,
    prepareZookeeperDraft,
    runFeatureCam,
  }: {
    graphSelections?: Selections['graphSelections']
    artifactGraph?: ArtifactGraph
    bodies?: Record<string, BodyType>
    engineInitiallyReady?: boolean
    runFeatureCam?: (request: CamFeatureRequest) => Promise<CamRun>
    prepareZookeeperDraft?: React.ComponentProps<
      typeof DfmReview
    >['prepareZookeeperDraft']
  } = {}
) {
  vi.stubGlobal('electron', { pluginIpc: { invoke }, runFeatureCam })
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
    systemDeps: { projectPath: signal('/project') },
    camRun: signal<CamRun | null>(null),
    camDfmReview: signal<CamDfmReview | null>(null),
    camDfmSelection: signal<CamDfmSelection | null>(null),
    dfmFeatureRequest: signal<DfmFeatureRequest | null>(null),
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
    isReady: engineInitiallyReady,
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
        prepareZookeeperDraft,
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

test('runs DfM Review on demand, reveals a requested feature, and selects its live faces', async () => {
  const invoke = vi.fn().mockResolvedValue(report)
  const { kclManager, modelingSend } = renderReview(invoke)
  const dfm = createDfmCommands(() => kclManager as unknown as KclManager)
  let selected
  act(() => {
    selected = dfm.execute({
      command_id: 'dfm.select_features',
      arguments: { selector: { ids: ['pocket:1'] } },
    })
  })
  await expect(selected).resolves.toEqual({
    status: 'selected',
    ids: ['pocket:1'],
  })
  expect(screen.getByRole('tab', { name: 'Features' })).toHaveAttribute(
    'aria-selected',
    'true'
  )
  expect(
    screen.getByRole('button', { name: 'Pocket on face 1' })
  ).toHaveAttribute('aria-pressed', 'true')
  expect(
    modelingSend.mock.lastCall?.[0].data.selection.graphSelections
  ).toEqual([
    { entityRef: { type: 'face', face_id: floor } },
    { entityRef: { type: 'face', face_id: wall } },
  ])

  act(() => {
    selected = dfm.execute({
      command_id: 'dfm.select_features',
      arguments: { selector: { category: 'Pocket' } },
    })
  })
  await expect(selected).resolves.toEqual({
    status: 'selected',
    ids: ['pocket:1'],
  })
  expect(
    screen.getByRole('button', { name: 'Pockets and recesses 1' })
  ).toHaveAttribute('aria-pressed', 'true')
  expect(invoke).toHaveBeenCalledOnce()
})

test('asks for a body when a DfM request spans an ambiguous model', async () => {
  const invoke = vi.fn().mockResolvedValue(report)
  const { kclManager, modelingSend } = renderReview(invoke, {
    graphSelections: [],
  })
  const dfm = createDfmCommands(() => kclManager as unknown as KclManager)
  let selected
  act(() => {
    selected = dfm.execute({
      command_id: 'dfm.select_features',
      arguments: { selector: { category: 'Pocket' } },
    })
  })
  await expect(selected).resolves.toEqual({
    status: 'unavailable',
    message: 'Select a body to run reports.',
  })
  expect(screen.getByRole('combobox', { name: 'Body' })).toBeVisible()
  expect(modelingSend).not.toHaveBeenCalled()
})

test('opens DfM for a CAM program and selects only its linked target faces', async () => {
  const { kclManager, modelingSend } = renderReview(
    vi.fn().mockResolvedValue(report)
  )
  const rough = {
    file: '/cam/run/gcode/02-top-rough.nc',
    name: '02-top-rough.nc',
  }
  act(() => {
    kclManager.camDfmSelection.value = { program: rough }
  })
  expect(screen.getByRole('region', { name: 'DfM Review' })).toBeVisible()
  await screen.findByRole('button', { name: 'Refresh reports' })

  const review = kclManager.camDfmReview.value
  if (!review) throw new Error('Expected a completed DfM review')
  act(() => {
    kclManager.camDfmSelection.value = {
      program: rough,
      target: { review, faceIds: [floor] },
    }
  })
  expect(screen.getByText('02-top-rough.nc · pocket:1')).toBeVisible()
  expect(
    screen.getByRole('button', { name: 'Pocket on face 1' })
  ).toHaveAttribute('aria-pressed', 'true')
  expect(
    modelingSend.mock.lastCall?.[0].data.selection.graphSelections
  ).toEqual([{ entityRef: { type: 'face', face_id: floor } }])

  const profile = { file: '/cam/run/gcode/profile.nc', name: 'profile.nc' }
  act(() => {
    kclManager.camDfmSelection.value = { program: profile }
  })
  expect(screen.queryByText('02-top-rough.nc · pocket:1')).toBeNull()
  expect(
    modelingSend.mock.lastCall?.[0].data.selection.graphSelections
  ).toEqual([])
  fireEvent.click(screen.getByRole('button', { name: 'Close DfM Review' }))
  act(() => {
    kclManager.camDfmSelection.value = {
      program: profile,
      target: { review, faceIds: [floor] },
    }
  })
  expect(screen.queryByRole('region', { name: 'DfM Review' })).toBeNull()
})

test('enables report controls when this scene starts and recovers after reconnect', async () => {
  const { engine } = renderReview(vi.fn().mockResolvedValue(report), {
    engineInitiallyReady: false,
    prepareZookeeperDraft: vi.fn(),
  })
  function announceSceneReady(connection: object) {
    act(() => {
      window.dispatchEvent(
        new CustomEvent(EngineConnectionManagerEvents.SceneReady, {
          detail: connection,
        })
      )
    })
  }

  engine.isReady = true
  fireEvent.click(screen.getByRole('button', { name: 'DfM Review' }))
  const refresh = await screen.findByRole('button', { name: 'Refresh reports' })
  const send = screen.getByRole('button', { name: 'Send to Zookeeper' })
  const body = screen.getByRole('combobox', { name: 'Body' })
  announceSceneReady({})
  expect(refresh).toBeDisabled()
  expect(send).toBeDisabled()
  expect(body).toBeDisabled()
  expect(screen.getByText('Waiting for the modeling engine.')).toBeVisible()

  const firstConnection = engine.connection
  announceSceneReady(firstConnection)
  expect(refresh).toBeEnabled()
  expect(send).toBeEnabled()
  expect(body).toBeEnabled()
  expect(screen.queryByText('Waiting for the modeling engine.')).toBeNull()

  act(() => {
    engine.isReady = false
    engine.dispatchEvent(new Event(EngineConnectionManagerEvents.Offline))
  })
  const run = screen.getByRole('button', { name: 'Run reports' })
  expect(run).toBeDisabled()
  expect(send).toBeDisabled()

  engine.connection = {}
  engine.isReady = true
  announceSceneReady(firstConnection)
  expect(run).toBeDisabled()
  announceSceneReady(engine.connection)
  expect(run).toBeEnabled()
  expect(send).toBeDisabled()
  fireEvent.click(run)
  await waitFor(() => expect(send).toBeEnabled())
})

test('uses the verified report to prepare a read-only Zookeeper draft', async () => {
  const prepareZookeeperDraft =
    vi.fn<
      NonNullable<
        React.ComponentProps<typeof DfmReview>['prepareZookeeperDraft']
      >
    >()
  const { kclManager, isExecutingSignal } = renderReview(
    vi.fn().mockResolvedValue(report),
    { prepareZookeeperDraft }
  )
  fireEvent.click(screen.getByRole('button', { name: 'DfM Review' }))
  const send = screen.getByRole('button', { name: 'Send to Zookeeper' })
  expect(send).toBeDisabled()
  await waitFor(() => expect(send).toBeEnabled())
  fireEvent.click(send)

  const [[editor, prompt, files, isCurrent]] = prepareZookeeperDraft.mock.calls
  expect(editor).toBe(kclManager)
  expect(send.querySelector('svg[aria-label="sparkles"]')).not.toBeNull()
  expect(prompt).toContain('highest-priority decisions')
  expect(prompt).toContain('ask about design intent')
  expect(prompt).toContain('Keep the model unchanged.')
  expect(prompt).not.toContain('End with this exact question')
  expect(prompt).not.toContain('Which of these would you like to address?')
  expect(prompt).not.toContain('unevaluated checks')
  expect(files).toHaveLength(1)
  expect(prompt).toContain(files[0].name)
  expect(files[0].type).toBe('application/json')
  expect(JSON.parse(await files[0].text())).toEqual(report.dfmReport)
  expect(isCurrent()).toBe(true)

  act(() => {
    isExecutingSignal.value = true
  })
  expect(isCurrent()).toBe(false)
  expect(send).toBeDisabled()
  expect(
    screen.getByText('Wait for the model to finish rendering.')
  ).toBeVisible()
  fireEvent.click(send)
  expect(prepareZookeeperDraft).toHaveBeenCalledTimes(1)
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
  expect(setFaceColors).toHaveBeenLastCalledWith(new Map())
  const finding = screen.getByRole('button', {
    name: /^Pocket exceeds tool reach\./,
  })
  expect(finding).not.toHaveTextContent('Local depth')
  fireEvent.click(screen.getByRole('button', { name: 'All colors' }))
  fireEvent.click(finding)
  expect(
    screen.getByRole('button', { name: 'Focused review', pressed: true })
  ).toBeVisible()
  expect(finding).toHaveTextContent('Local depth 12 mm')
  expect(finding).toHaveTextContent('Cutter diameter 2 mm')
  expect(finding).toHaveTextContent('Measured ratio 6×')
  expect(finding).toHaveTextContent('Diameter for ≤4:1 3 mm')
  expect(setFaceColors).toHaveBeenLastCalledWith(
    new Map([
      [floor, '#D55E00'],
      [wall, '#D55E00'],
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
  const modelContext = kclManager.modelingState.context
  const paneSelection = modelContext.selectionRanges
  pick(neighboringFace)
  expect(finding).toHaveAttribute('aria-pressed', 'false')
  expect(finding).not.toHaveTextContent('Local depth')
  expect(setFaceColors).toHaveBeenLastCalledWith(new Map())
  expect(modelContext.selectionRanges).toBe(paneSelection)
  expect(modelingSend).toHaveBeenCalledTimes(1)

  const shiftSelection: Selections = {
    ...paneSelection,
    graphSelections: [
      ...paneSelection.graphSelections,
      { entityRef: { type: 'face', face_id: neighboringFace } },
    ],
  }
  modelContext.selectionRanges = shiftSelection
  pick(floor)
  expect(finding).toHaveAttribute('aria-pressed', 'true')
  expect(modelContext.selectionRanges).toBe(shiftSelection)
  expect(modelingSend).toHaveBeenCalledTimes(1)
  const faceReports = screen.getByRole('combobox', {
    name: 'Reports for this face',
  })
  const options = within(faceReports).getAllByRole('option')
  expect(options).toHaveLength(3)
  expect(options[0]).toHaveTextContent('Pocket exceeds tool reach.')
  expect(options[1]).toHaveTextContent('Finding 1 · Tool context is missing.')
  expect(options[2]).toHaveTextContent('Finding 2 · Tool context is missing.')
  fireEvent.change(faceReports, {
    target: { value: options[2].getAttribute('value') },
  })
  expect(
    screen.getByRole('button', {
      name: /^Finding 2 · Tool context is missing\./,
      pressed: true,
    })
  ).toHaveTextContent('Thickness 2 mm')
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

test('groups DfM findings by rule and colors the focused geometry until all colors is enabled', async () => {
  const groupedDfmReport = {
    ...report,
    dfmReport: {
      schema: 'fruit-loops.dfm-report',
      schema_version: 1,
      findings: [
        {
          id: 'finding:corners',
          rule: '30',
          status: 'conditional',
          severity: 'warning',
          message: 'The pockets need different cutter sizes.',
          approach_direction: [0, -1, 0],
          radius_groups: [{ radius_mm: 2 }],
          face_ids: [1],
        },
        {
          id: 'finding:wall',
          rule: '33',
          status: 'flagged',
          severity: 'error',
          message: 'Wall is too thin.',
          face_ids: [3],
        },
        {
          id: 'finding:pocket-1',
          rule: '32',
          status: 'flagged',
          severity: 'error',
          message: 'First pocket exceeds tool reach.',
          face_ids: [1],
        },
        {
          id: 'finding:pocket-2',
          rule: '32',
          status: 'flagged',
          severity: 'error',
          message: 'Second pocket exceeds tool reach.',
          face_ids: [2],
        },
        {
          id: 'finding:setups',
          rule: '41',
          status: 'conditional',
          severity: 'warning',
          message: 'The part needs two setups.',
          verified_pocket_recess_direction_count: 2,
          face_ids: [1, 2, 3],
        },
        {
          id: 'finding:context',
          rule: '35',
          status: 'not_evaluated',
          message: 'Tool context is missing.',
          face_ids: [1],
        },
        {
          id: 'finding:bore',
          rule: '36',
          status: 'pass',
          message: 'Bore depth is within reach.',
          face_ids: [2],
        },
      ],
    },
  } satisfies typeof report
  const { kclManager, modelingSend, pick } = renderReview(
    vi.fn().mockResolvedValue(groupedDfmReport)
  )
  fireEvent.click(screen.getByRole('button', { name: 'DfM Review' }))
  await screen.findByRole('button', { name: 'Pocket on face 1' })
  fireEvent.click(screen.getByRole('tab', { name: 'DfM' }))
  const focusedReview = screen.getByRole('button', { name: 'Focused review' })
  const allColors = screen.getByRole('button', { name: 'All colors' })
  const findings = within(screen.getByRole('list', { name: 'DfM findings' }))
  const setFaceColors = kclManager.sceneInfra.localRenderer.setFaceColors
  const pocketRule = findings.getByRole('button', {
    name: 'Rule 32 · Pocket depth-to-cutter ratio 2',
  })
  const wallRule = findings.getByRole('button', {
    name: 'Rule 33 · Minimum wall thickness 1',
  })
  const pocketDisclosure = findings.getByRole('button', {
    name: 'Collapse Rule 32 · Pocket depth-to-cutter ratio',
  })
  expect(findings.getAllByRole('button', { name: /^Rule (32|33) ·/ })).toEqual([
    pocketRule,
    wallRule,
  ])
  expect(
    findings.getByRole('button', { name: 'Needs review 3' })
  ).toHaveAttribute('aria-expanded', 'true')
  const advisory = findings.getByRole('button', { name: 'Advisory 2' })
  const passed = findings.getByRole('button', { name: 'Passed 1' })
  for (const disclosure of [
    advisory,
    findings.getByRole('button', { name: 'Not evaluated 1' }),
    passed,
  ]) {
    expect(disclosure).toHaveAttribute('aria-expanded', 'false')
  }
  expect(focusedReview).toHaveAttribute('aria-pressed', 'true')
  expect(setFaceColors).toHaveBeenLastCalledWith(new Map())
  pick(floor)
  expect(
    findings.getByRole('button', {
      name: /^First pocket exceeds tool reach\./,
      pressed: true,
    })
  ).toBeVisible()
  expect(advisory).toHaveAttribute('aria-expanded', 'false')
  fireEvent.click(passed)
  expect(
    findings.getByRole('button', { name: 'Rule 36 · Bore depth 1' })
  ).toBeVisible()

  fireEvent.click(advisory)
  fireEvent.click(
    findings.getByRole('button', { name: 'Expand Rule 41 · Setup directions' })
  )
  const setups = findings.getByRole('button', {
    name: /^The part needs two setups\./,
  })
  const nativeSelection = kclManager.modelingState.context.selectionRanges
  fireEvent.click(setups)
  expect(setups).toHaveAttribute('aria-pressed', 'true')
  expect(setups).toHaveTextContent('Pocket directions 2')
  expect(setFaceColors).toHaveBeenLastCalledWith(new Map())
  expect(modelingSend).not.toHaveBeenCalled()
  expect(kclManager.modelingState.context.selectionRanges).toBe(nativeSelection)

  fireEvent.click(
    findings.getByRole('button', {
      name: 'Expand Rule 30 · Corner radius consistency',
    })
  )
  const corners = findings.getByRole('button', { name: /^Approach −Y/ })
  expect(corners).not.toHaveTextContent('Radius 2 mm')
  fireEvent.click(corners)
  expect(corners).toHaveTextContent('The pockets need different cutter sizes.')
  expect(corners).toHaveTextContent('Radius 2 mm')

  const pocketFindings = { name: /pocket exceeds tool reach\./ }
  expect(findings.getAllByRole('button', pocketFindings)).toHaveLength(2)
  fireEvent.click(pocketDisclosure)
  expect(findings.queryAllByRole('button', pocketFindings)).toHaveLength(0)
  fireEvent.click(allColors)
  fireEvent.click(pocketRule)
  expect(focusedReview).toHaveAttribute('aria-pressed', 'true')
  expect(pocketRule).toHaveAttribute('aria-pressed', 'true')
  expect(pocketDisclosure).toHaveAttribute('aria-expanded', 'false')
  expect(
    modelingSend.mock.lastCall?.[0].data.selection.graphSelections
  ).toEqual(
    [floor, wall].map((face_id) => ({ entityRef: { type: 'face', face_id } }))
  )
  expect(setFaceColors).toHaveBeenLastCalledWith(
    new Map([
      [floor, '#D55E00'],
      [wall, '#D55E00'],
    ])
  )

  fireEvent.click(allColors)
  expect(allColors).toHaveAttribute('aria-pressed', 'true')
  expect(pocketRule).toHaveAttribute('aria-pressed', 'true')
  expect(setFaceColors).toHaveBeenLastCalledWith(
    new Map([
      [floor, '#D55E00'],
      [wall, '#D55E00'],
      [neighboringFace, '#D55E00'],
    ])
  )
  fireEvent.click(screen.getByRole('button', { name: 'Clear focus' }))
  expect(pocketRule).toHaveAttribute('aria-pressed', 'false')
  expect(allColors).toHaveAttribute('aria-pressed', 'true')
  fireEvent.click(focusedReview)
  expect(setFaceColors).toHaveBeenLastCalledWith(new Map())
})

const groupedReport = {
  ...report,
  featureReport: {
    schema: 'fruit-loops.feature-report',
    schema_version: 1,
    faces: [{ id: 1 }, { id: 2 }, { id: 3 }],
    features: {
      pockets: { 'pocket:1': { floor_face: 1, face_ids: [1] } },
      recesses: { 'recess:1': { back_face: 2, face_ids: [1, 2] } },
      holes: { 'hole:1': { kind: 'blind_cylindrical', wall_face_ids: [3] } },
    },
    coverage: { part_coverage: 'not_evaluated', unclassified_regions: [] },
  },
} satisfies typeof report

test('generates feature CAM from the selected group using the reviewed archive and UUIDs', async () => {
  const run = {
    directory: '/cam/run-1/gcode',
    programs: [],
    label: 'Pockets and recesses',
  }
  const runFeatureCam = vi.fn().mockResolvedValue(run)
  const invoke = vi.fn().mockResolvedValue({
    ...groupedReport,
    featureReport: {
      ...groupedReport.featureReport,
      features: {
        ...groupedReport.featureReport.features,
        pockets: {
          'pocket:1': {
            floor_face: 1,
            face_ids: [1, 2],
            approach_direction: [0, 0, 1],
          },
        },
      },
    },
  })
  const { kclManager } = renderReview(invoke, { runFeatureCam })
  fireEvent.click(screen.getByRole('button', { name: 'DfM Review' }))
  fireEvent.click(
    await screen.findByRole('button', { name: 'Pockets and recesses 2' })
  )
  expect(screen.getByText('1 of 2 features supported')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Generate CAM' }))
  await waitFor(() =>
    expect(kclManager.camRun.value).toEqual({
      ...run,
      sourcePath: '/project/main.kcl',
      projectPath: '/project',
    })
  )
  expect(runFeatureCam).toHaveBeenCalledExactlyOnceWith({
    archive: 'AQID',
    label: 'Pockets and recesses',
    sourcePath: '/project/main.kcl',
    projectPath: '/project',
    features: [
      {
        id: 'pocket:1',
        kind: 'pocket',
        faceIds: [floor, wall],
        targetIds: [floor],
        approach: [0, 0, 1],
      },
    ],
  })
  fireEvent.click(screen.getByRole('button', { name: 'Blind holes 1' }))
  expect(screen.getByRole('button', { name: 'Generate CAM' })).toBeDisabled()
})

test('focuses a feature group independently from its disclosure and restores the full palette', async () => {
  const user = userEvent.setup()
  const invoke = vi.fn().mockResolvedValue(groupedReport)
  const { kclManager, modelingSend } = renderReview(invoke)
  fireEvent.click(screen.getByRole('button', { name: 'DfM Review' }))
  const group = await screen.findByRole('button', {
    name: 'Pockets and recesses 2',
  })
  const disclosure = screen.getByRole('button', {
    name: 'Collapse Pockets and recesses',
  })
  const showAll = screen.getByRole('button', { name: 'Show all' })
  const setFaceColors = kclManager.sceneInfra.localRenderer.setFaceColors
  const fullPalette = new Map([
    [floor, '#009E73'],
    [wall, '#009E73'],
    [neighboringFace, '#56B4E9'],
  ])
  expect(group).toHaveAttribute('aria-pressed', 'false')
  expect(disclosure).toHaveAttribute('aria-expanded', 'true')
  expect(setFaceColors).toHaveBeenLastCalledWith(fullPalette)

  fireEvent.click(group)
  expect(group).toHaveAttribute('aria-pressed', 'true')
  expect(disclosure).toHaveAttribute('aria-expanded', 'true')
  expect(
    modelingSend.mock.lastCall?.[0].data.selection.graphSelections
  ).toEqual(
    [floor, wall].map((face_id) => ({
      entityRef: { type: 'face', face_id },
    }))
  )
  expect(setFaceColors).toHaveBeenLastCalledWith(
    new Map([
      [floor, '#009E73'],
      [wall, '#009E73'],
      [neighboringFace, '#8fb7cd'],
    ])
  )

  fireEvent.click(disclosure)
  expect(disclosure).toHaveAttribute('aria-expanded', 'false')
  expect(group).toHaveAttribute('aria-pressed', 'true')
  expect(screen.queryByRole('button', { name: /Pocket on face/ })).toBeNull()
  showAll.focus()
  await user.keyboard('{Enter}')
  expect(showAll).toHaveFocus()
  expect(showAll).toHaveAttribute('aria-disabled', 'true')
  expect(group).toHaveAttribute('aria-pressed', 'false')
  expect(disclosure).toHaveAttribute('aria-expanded', 'false')
  expect(setFaceColors).toHaveBeenLastCalledWith(fullPalette)
  expect(modelingSend.mock.lastCall?.[0].data.selection).toEqual({
    graphSelections: [],
    otherSelections: [],
  })

  fireEvent.click(group)
  expect(disclosure).toHaveAttribute('aria-expanded', 'false')
  fireEvent.click(group)
  expect(group).toHaveAttribute('aria-pressed', 'false')
  expect(setFaceColors).toHaveBeenLastCalledWith(fullPalette)

  fireEvent.click(group)
  fireEvent.click(disclosure)
  const pocket = screen.getByRole('button', { name: 'Pocket on face 1' })
  fireEvent.click(pocket)
  expect(pocket).toHaveAttribute('aria-pressed', 'true')
  expect(group).toHaveAttribute('aria-pressed', 'false')
  expect(setFaceColors).toHaveBeenLastCalledWith(
    new Map([
      [floor, '#009E73'],
      [wall, '#72afa5'],
      [neighboringFace, '#8fb7cd'],
    ])
  )
  fireEvent.click(pocket)
  expect(pocket).toHaveAttribute('aria-pressed', 'false')
  expect(setFaceColors).toHaveBeenLastCalledWith(fullPalette)
  expect(disclosure).toHaveAttribute('aria-expanded', 'true')
  expect(invoke).toHaveBeenCalledTimes(1)
})

test('reveals viewport picks and restores the report palette without clearing native selection', async () => {
  const { kclManager, pick, modelingSend } = renderReview(
    vi.fn().mockResolvedValue(groupedReport)
  )
  fireEvent.click(screen.getByRole('button', { name: 'DfM Review' }))
  const group = await screen.findByRole('button', {
    name: 'Pockets and recesses 2',
  })
  const pocketDisclosure = screen.getByRole('button', {
    name: 'Collapse Pockets and recesses',
  })
  const holeDisclosure = screen.getByRole('button', {
    name: 'Expand Blind holes',
  })
  const showAll = screen.getByRole('button', { name: 'Show all' })
  const row = screen.getByText('Blind hole · hole:1').closest('button')
  if (!row) throw new Error('Expected a blind hole row')
  const scrollIntoView = vi.fn()
  row.scrollIntoView = scrollIntoView
  expect(row).not.toBeVisible()

  fireEvent.click(group)
  pick(neighboringFace)
  expect(group).toHaveAttribute('aria-pressed', 'false')
  expect(pocketDisclosure).toHaveAttribute('aria-expanded', 'false')
  expect(holeDisclosure).toHaveAttribute('aria-expanded', 'true')
  expect(row).toBeVisible()
  expect(row).toHaveAttribute('aria-pressed', 'true')
  expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' })
  expect(modelingSend).toHaveBeenCalledTimes(1)

  const nativeSelection: Selections = {
    graphSelections: [
      { entityRef: { type: 'face', face_id: neighboringFace } },
    ],
    otherSelections: [],
  }
  const modelContext = kclManager.modelingState.context
  modelContext.selectionRanges = nativeSelection
  fireEvent.click(showAll)
  expect(row).toHaveAttribute('aria-pressed', 'false')
  expect(modelContext.selectionRanges).toBe(nativeSelection)
  expect(modelingSend).toHaveBeenCalledTimes(1)

  fireEvent.click(row)
  const paneSelection = modelContext.selectionRanges
  pick('995a401c-e031-431c-92eb-51399168246b')
  expect(row).toHaveAttribute('aria-pressed', 'false')
  expect(holeDisclosure).toHaveAttribute('aria-expanded', 'true')
  expect(showAll).toHaveAttribute('aria-disabled', 'true')
  expect(modelContext.selectionRanges).toBe(paneSelection)
  expect(modelingSend).toHaveBeenCalledTimes(2)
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
  const { kclManager, modelingSend, pick, sendSceneCommand } = renderReview(
    invoke,
    { graphSelections: [], bodies: { 'body-b': 'solid' } }
  )
  fireEvent.click(screen.getByRole('button', { name: 'DfM Review' }))
  await screen.findByRole('button', { name: /Pocket on face 1/ })
  const sceneCommandCount = sendSceneCommand.mock.calls.length
  const setFaceColors = kclManager.sceneInfra.localRenderer.setFaceColors
  fireEvent.click(screen.getByRole('tab', { name: 'DfM' }))
  const allColors = screen.getByRole('button', { name: 'All colors' })
  fireEvent.click(allColors)
  expect(allColors).toHaveAttribute('aria-pressed', 'true')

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
  expect(
    screen.getByRole('button', { name: 'Focused review', pressed: true })
  ).toBeVisible()
  expect(setFaceColors).toHaveBeenLastCalledWith(new Map())
  const disclosure = screen.getByRole('button', {
    name: 'Collapse Rule 32 · Pocket depth-to-cutter ratio',
  })
  const needsReview = screen.getByRole('button', { name: 'Needs review 1' })
  fireEvent.click(disclosure)
  fireEvent.click(needsReview)
  const finding = screen
    .getByText('Pocket exceeds tool reach.')
    .closest('button')
  if (!finding) {
    throw new Error('Expected a DfM finding')
  }
  const scrollIntoView = vi.fn()
  finding.scrollIntoView = scrollIntoView
  expect(finding).not.toBeVisible()
  const selectionCallCount = modelingSend.mock.calls.length
  fireEvent.click(screen.getByRole('button', { name: 'All colors' }))
  pick(floor)
  expect(
    screen.getByRole('button', { name: 'Focused review', pressed: true })
  ).toBeVisible()
  expect(needsReview).toHaveAttribute('aria-expanded', 'true')
  expect(disclosure).toHaveAttribute('aria-expanded', 'true')
  expect(finding).toBeVisible()
  expect(finding).toHaveAttribute('aria-pressed', 'true')
  expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' })
  expect(modelingSend).toHaveBeenCalledTimes(selectionCallCount)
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
    'Wait for the model to finish rendering.'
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
  act(() => {
    isExecutingSignal.value = false
  })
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
  expect(dfmFaceColors(parsed.rows.dfm, [], true)).toEqual(
    new Map([
      [floor, '#D55E00'],
      [wall, '#D55E00'],
    ])
  )
})
