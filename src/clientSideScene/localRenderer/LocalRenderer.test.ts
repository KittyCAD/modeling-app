import type { CameraControls } from '@src/clientSideScene/CameraControls'
import type { LocalViewRenderer } from '@src/clientSideScene/localRenderer/host'
import type { KITTYCAD_GLTF } from '@src/clientSideScene/localRenderer/KITTYCAD_GLTF'
import type * as FaceBatches from '@src/clientSideScene/localRenderer/faceBatches'
import type * as FaceDepthBias from '@src/clientSideScene/localRenderer/faceDepthBias'
import { applyFaceDepthBias } from '@src/clientSideScene/localRenderer/faceDepthBias'
import {
  buildDrawnFaces,
  type DrawnFaces,
} from '@src/clientSideScene/localRenderer/faceBatches'
import { ConnectionManager } from '@src/lib/engineConnection/connectionManager'
import { sceneSelectionAdapter } from '@src/lib/kcl/scene/selectionAdapter'
import type { SettingsActorType } from '@src/machines/settingsMachine'
import type { EntityType, WebSocketResponse } from '@kittycad/lib'
import { type ReadonlySignal, signal } from '@preact/signals-core'
import type { TessellationResponse } from '@src/clientSideScene/localRenderer/nativeBrep/protocol'
import type { KclManager } from '@src/lang/KclManager'
import { legacyLocalRendererHost } from '@src/clientSideScene/localRenderer/legacyHost'
import type { LocalSelectionCommandHandler } from '@src/clientSideScene/localSelectionCommandProxy'
import type { EngineCommand } from '@src/lang/std/artifactGraph'
import type ModelingAppFile from '@src/lib/modelingAppFile'
import { Signal } from '@src/lib/signal'
import { defaultSelectionFilter } from '@src/lib/selectionFilterUtils'
import { Themes } from '@src/lib/theme'
import { reportRejection } from '@src/lib/trap'
import {
  BoxGeometry,
  Box3,
  BufferGeometry,
  Float32BufferAttribute,
  Group,
  Mesh,
  type Object3D,
  OrthographicCamera,
  PerspectiveCamera,
  Scene,
  Vector3,
} from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import {
  CanvasTarget,
  MeshStandardNodeMaterial,
  WebGPURenderer,
} from 'three/webgpu'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@src/lang/KclManager', () => ({
  KclManagerEvents: {
    ExecutionDone: 'execution-done',
    FileChanged: 'file-changed',
  },
}))
vi.mock('@src/lib/debugger', () => ({ EngineDebugger: { addLog: vi.fn() } }))
vi.mock('@src/lib/settings/settingsUtils', () => ({
  jsAppSettings: () => ({ settings: { modeling: { base_unit: 'mm' } } }),
}))
vi.mock('@src/lib/trap', () => ({ reportRejection: vi.fn() }))
vi.mock(
  '@src/clientSideScene/localRenderer/faceDepthBias',
  async (importOriginal) => {
    const actual = await importOriginal<typeof FaceDepthBias>()
    return {
      ...actual,
      applyFaceDepthBias: vi.fn(actual.applyFaceDepthBias),
    }
  }
)
vi.mock(
  '@src/clientSideScene/localRenderer/faceBatches',
  async (importOriginal) => {
    const actual = await importOriginal<typeof FaceBatches>()
    return { ...actual, buildDrawnFaces: vi.fn(actual.buildDrawnFaces) }
  }
)
vi.mock('@src/lib/clientErrors', () => ({
  ClientErrorCode: { LocalRendererFailure: 'local_renderer_failure' },
  reportClientError: vi.fn(async () => {}),
}))
vi.mock('@src/lib/resetCameraPosition', () => ({
  resetCameraPosition: vi.fn(async () => {}),
}))

import {
  type FrameSize,
  LocalRenderer,
  assignFaceUuids,
} from '@src/clientSideScene/localRenderer/LocalRenderer'
import {
  getBodyEdges,
  getSketchLineColor,
} from '@src/clientSideScene/localRenderer/EdgeRenderer'
import { PlaneRenderer } from '@src/clientSideScene/localRenderer/PlaneRenderer'
import { reportClientError } from '@src/lib/clientErrors'
import { resetCameraPosition } from '@src/lib/resetCameraPosition'
import type { Artifact } from '@src/lang/wasm'

// Exercise the real export/GLTFLoader lifecycle without requesting a GPU device.
type RendererInternals = {
  capturePreviewFrame(): HTMLCanvasElement | undefined
  initialize(): Promise<void>
  scheduleRender(): void
  prepareDepth(): void
  render(size: FrameSize): void
  gpu: FakeGpu | null
  currentModel: Group | null
  executionPreviewModel: Object3D | null
  nextExecutionPreviewAt: number
  nativePreviewBusy: boolean
  nativePreviewUnavailable: boolean
  nativePreviewNotice: HTMLDivElement | null
  captureExecutionPreview: NonNullable<
    ConnectionManager['executionBatchPreview']
  >
  drawnFaces: DrawnFaces | null
  targetsByEntityId: Map<string, Mesh[]>
  loadedSceneGeneration: number | null
  rebuildSelectionTargets(): void
  camera: PerspectiveCamera | OrthographicCamera | null
  handleLocalSelectionCommand: LocalSelectionCommandHandler
  syncSelectionFromEngine(): Promise<void>
  baseRenderDirty: boolean
  pointerOverCanvas: boolean
  ambientOcclusionPipeline: {
    pipeline: { dispose(): void }
    scenePass: { dispose(): void }
    aoPass: { dispose(): void }
    denoisePass: { dispose(): void } | null
    denoiseNoiseTexture: { dispose(): void } | null
  } | null
}

// What initialize() creates, minus the GPU. Only the plane renderer is real.
function fakeGpu() {
  const lines = () => ({
    lines: {},
    getSelectionTargets: vi.fn(() => []),
    buildEdges: vi.fn(),
    addTo: vi.fn(),
    removeFromParent: vi.fn(),
    setVisible: vi.fn(),
    setColor: vi.fn(),
    dispose: vi.fn(),
  })
  return {
    renderer: {
      dispose: vi.fn(() => Promise.resolve()),
      domElement: document.createElement('canvas'),
      getPixelRatio: vi.fn(() => 1),
    },
    device: null,
    scene: new Scene(),
    envMapLoader: { dispose: vi.fn() },
    edgeRenderer: lines(),
    sketchLineRenderer: lines(),
    planeRenderer: new PlaneRenderer(Themes.Light),
    integerIdPicker: {
      pick: vi.fn<() => Promise<{ target: Mesh | null; stale: boolean }>>(),
      invalidate: vi.fn(),
      setTargets: vi.fn(),
      clearModel: vi.fn(),
      dispose: vi.fn(),
    },
    selectionHighlightRenderer: {
      beginFrame: vi.fn(() => false),
      render: vi.fn(),
      setTargets: vi.fn(),
      setHover: vi.fn(),
      setSelection: vi.fn(),
      setBackgroundColor: vi.fn(),
      clearModel: vi.fn(),
      dispose: vi.fn(),
    },
    mbdRenderer: {
      setVisible: vi.fn(),
      setGeometry: vi.fn(),
      update: vi.fn(() => Promise.resolve()),
      updateView: vi.fn(),
      setTheme: vi.fn(),
      getBounds: vi.fn(() => new Box3()),
      getVisibleBounds: vi.fn(() => new Box3()),
      getSelectionBounds: vi.fn(() => new Box3()),
      getPickTargets: vi.fn(() => []),
      setHovered: vi.fn(() => false),
      setSelected: vi.fn(() => false),
      clear: vi.fn(),
      dispose: vi.fn(),
    },
  }
}
type FakeGpu = ReturnType<typeof fakeGpu>

function fixture(
  camera: PerspectiveCamera | OrthographicCamera = new PerspectiveCamera(
    45,
    1,
    0.1,
    10000
  ),
  claimInitialCameraFrame?: () => boolean,
  executionRevision?: ReadonlySignal<number>,
  framingCamera = signal(false),
  commands?: ConnectionManager
) {
  const pendingCommands: ConnectionManager['pendingCommands'] = {}
  const manager = Object.assign(new EventTarget(), {
    path: '/model.kcl',
    hasErrors() {
      return this.diagnosticsSignal.peek().some((d) => d.severity === 'error')
    },
    diagnosticsSignal: signal<{ severity: string }[]>([]),
    artifactGraph: new Map<
      string,
      Artifact | { type: 'sweep'; surfaceIds: string[] }
    >([['triangle', { type: 'sweep', surfaceIds: ['face', 'missing'] }]]),
    engineSceneGenerationSignal: signal(0),
    execState: { engineSceneGeneration: null as number | null },
    isExecutingSignal: signal(false),
    selectionFilter: signal<EntityType[]>([...defaultSelectionFilter]),
    get isExecuting() {
      return this.isExecutingSignal.value
    },
    systemDeps: { settings: {} },
    engineCommandManager: {
      pendingCommands,
      sendSceneCommand: vi.fn(),
      sendCommand: vi
        .fn()
        .mockResolvedValue([
          { success: true, resp: { type: 'export', data: { files: [] } } },
        ]),
      executionIsStale: false,
    },
    rustContext: {
      defaultPlanes: { xy: 'plane-xy', yz: 'plane-yz', xz: 'plane-xz' },
      export: vi
        .fn<() => Promise<ModelingAppFile[] | undefined>>()
        .mockResolvedValue([triangleGlb()]),
    },
    sceneInfra: {
      baseUnitMultiplier: 1,
      baseUnitChange: new Signal(),
      camControls: {
        camera,
        isDragging: false,
        wasDragging: false,
        hoverPickingDisabled: false,
        target: new Vector3(),
        onCameraChange: vi.fn(),
        zoomToFit: vi.fn<CameraControls['zoomToFit']>(async () => {}),
        isBoxInView: vi.fn(() => true),
        cancelZoomToFit: vi.fn(),
        zoomInteractionRevision: 0,
      },
    },
  })
  Object.defineProperty(manager, 'isExecuting', {
    get: () => manager.isExecutingSignal.value,
  })
  manager.sceneInfra.camControls.camera.position.set(100, -100, 100)
  const onModelLoadSettled = vi.fn()
  const onRendererFailed = vi.fn()
  const container = document.createElement('div')
  const host = {
    ...legacyLocalRendererHost(manager as unknown as KclManager),
    ...(commands ? { commands } : {}),
    claimInitialCameraFrame,
    executionRevision,
    framingCamera,
  }
  const renderer = new LocalRenderer(container, host, {
    theme: Themes.Light,
    enableSSAO: false,
    viewportRendering: 'default',
    shouldHighlightEdges: false,
    fixedSizeGrid: true,
    backfaceColor: '#00D5FF',
    onModelLoadSettled,
    onRendererFailed,
  })
  const state = renderer as unknown as RendererInternals
  const gpu = fakeGpu()
  state.gpu = gpu
  // Executions rebuild the engine scene unless they were answered from the cache.
  const done = (successful = true, sceneChanged = true) => {
    if (sceneChanged) manager.engineSceneGenerationSignal.value += 1
    manager.isExecutingSignal.value = false
    manager.dispatchEvent(
      new CustomEvent('execution-done', {
        detail: { successful, isInterrupted: false, hasErrors: !successful },
      })
    )
  }
  return {
    container,
    renderer,
    host,
    state,
    gpu,
    manager,
    done,
    onModelLoadSettled,
    onRendererFailed,
  }
}

function stubPreviewWorker() {
  const worker = {
    postMessage: vi.fn(),
    terminate: vi.fn(),
    onerror: null,
    onmessage: null as
      | ((event: MessageEvent<TessellationResponse>) => void)
      | null,
  }
  vi.stubGlobal(
    'Worker',
    vi.fn(function () {
      return worker
    })
  )
  return worker
}

function previewWorkerResult(
  worker: ReturnType<typeof stubPreviewWorker>,
  faceCount = 1
): MessageEvent<TessellationResponse> {
  const request = worker.postMessage.mock.lastCall?.[0]
  if (!request) throw new Error('No preview submitted to the worker')
  return new MessageEvent<TessellationResponse>('message', {
    data: {
      id: request.id,
      positions: new Float32Array(faceCount ? [0, 0, 0, 1, 0, 0, 0, 1, 0] : []),
      normals: new Float32Array(faceCount ? [0, 0, 1, 0, 0, 1, 0, 0, 1] : []),
      faceCount,
    },
  })
}

function nativeExportResponse() {
  return [
    {
      success: true,
      resp: {
        type: 'export',
        data: { files: [{ name: 'output.3dm.zst', contents: [123, 125] }] },
      },
    },
  ]
}
describe('exported face planes', () => {
  it('associates analytic surface data with the matching face mesh', () => {
    const mesh = new Mesh()
    const scene = new Group()
    scene.add(mesh)
    const gltf = {
      scene,
      parser: {
        json: {
          meshes: [
            { primitives: [{ extras: { KITTYCAD: { faceIndex: 1 } } }] },
          ],
        },
        associations: new Map([[mesh, { meshes: 0, primitives: 0 }]]),
      },
      userData: {
        gltfExtensions: {
          KITTYCAD_boundary_representation: {
            faces: [
              // No triangles, so it has no primitive
              {
                surface: [0, 1],
                extras: { KITTYCAD: { uuid: 'empty-face' } },
              },
              {
                surface: [0, 1],
                extras: { KITTYCAD: { uuid: 'planar-face' } },
              },
            ],
            surfaces: [
              { type: 'plane', plane: { normal: [0, 0, 1], point: [0, 0, 2] } },
            ],
          },
        },
      },
    } as unknown as KITTYCAD_GLTF
    const planes = assignFaceUuids(gltf)
    expect(mesh.userData.faceUuid).toBe('planar-face')
    expect(planes.get(mesh)?.constant).toBe(-2)
  })
})

it('filters seam edges when the exported surface has no boundary edges', () => {
  const solid = (uuid: string, mesh: number) => ({
    mesh,
    shells: [[mesh, 1]],
    extras: { KITTYCAD: { uuid } },
  })
  const gltf = {
    userData: {
      gltfExtensions: {
        KITTYCAD_boundary_representation: {
          solids: [solid('torus', 0), solid('sphere', 1)],
          shells: [{ faces: [[0, 1]] }, { faces: [[1, 1]] }],
          // The torus omits loops. The sphere has two empty loops.
          faces: [
            {},
            {
              loops: [
                [0, 1],
                [1, 1],
              ],
            },
          ],
          loops: [{ edges: [] }, { edges: [] }],
          edges: ['major', 'minor', 'meridian'].map((uuid) => ({
            extras: { KITTYCAD: { uuid } },
          })),
        },
      },
    },
  } as unknown as KITTYCAD_GLTF
  const artifacts = new Map<string, Artifact>([
    ['torus', { type: 'path', sweepId: 'ring' } as Artifact],
    ['ring', { type: 'sweep', edgeIds: ['major', 'minor'] } as Artifact],
    ['sphere', { type: 'path', sweepId: 'ball' } as Artifact],
    ['ball', { type: 'sweep', edgeIds: ['meridian'] } as Artifact],
  ])
  expect(getBodyEdges(gltf, artifacts, new Set([0]))).toEqual([
    { index: 2, uuid: 'meridian' },
  ])
  expect(getBodyEdges(gltf, artifacts, new Set([1]))).toEqual([
    { index: 0, uuid: 'major' },
    { index: 1, uuid: 'minor' },
  ])
})

it('filters pattern seams by copy even when the copies have different edge counts', () => {
  const gltf = {
    userData: {
      gltfExtensions: {
        KITTYCAD_boundary_representation: {
          solids: ['near', 'far'].map((uuid, mesh) => ({
            mesh,
            shells: [],
            extras: { KITTYCAD: { uuid } },
          })),
          edges: ['a', 'b', 'c'].map((uuid) => ({
            extras: { KITTYCAD: { uuid } },
          })),
        },
      },
    },
  } as unknown as KITTYCAD_GLTF
  const pattern: Extract<Artifact, { type: 'pattern' }> = {
    type: 'pattern',
    id: 'pattern',
    subType: 'linear',
    sourceId: 'source',
    copyIds: ['near', 'far'],
    copyFaceIds: [],
    copyEdgeIds: ['a', 'b', 'c'],
    copyEdgeOwnerIndices: [0, 1, 0],
    codeRef: { range: [0, 1, 0], pathToNode: [], nodePath: { steps: [] } },
  }
  const artifacts = new Map([[pattern.id, pattern]])
  const edges = (...hidden: number[]) =>
    getBodyEdges(gltf, artifacts, new Set(hidden)).map((edge) => edge.uuid)
  expect(edges()).toEqual(['a', 'b', 'c'])
  expect(edges(0)).toEqual(['b'])
  expect(edges(1)).toEqual(['a', 'c'])
  expect(edges(0, 1)).toEqual([])

  // Older artifacts provide no ownership information for individual copies.
  delete pattern.copyEdgeOwnerIndices
  expect(edges(0)).toEqual(['a', 'b', 'c'])
})

describe('local GLB loading', () => {
  beforeEach(() => {
    const prototype = LocalRenderer.prototype as unknown as RendererInternals
    vi.spyOn(prototype, 'initialize').mockResolvedValue(undefined)
    vi.spyOn(prototype, 'scheduleRender').mockImplementation(() => {})
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    // The unit project keeps mock calls between tests, which run shuffled, so
    // clear the camera reset mock.
    vi.mocked(resetCameraPosition).mockClear()
    // Also drop what a failed test queued on these but never used. They go
    // back to passing through to the real functions.
    vi.mocked(applyFaceDepthBias).mockReset()
    vi.mocked(buildDrawnFaces).mockReset()
  })
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it.each([
    {
      dpr: 1,
      rect: new DOMRect(384.375, 114.625, 626.25, 472.75),
      expected: [627, 472],
    },
    { dpr: 1.1, rect: new DOMRect(0, 0, 576.3, 311), expected: [634, 342] },
    { dpr: 2, rect: new DOMRect(0, 0, 553, 690), expected: [1106, 1380] },
  ])(
    'fits the canvas to the painted edges at DPR $dpr',
    ({ dpr, rect, expected }) => {
      vi.stubGlobal('devicePixelRatio', dpr)
      const { renderer, state, gpu, container } = fixture()
      vi.spyOn(container, 'clientWidth', 'get').mockReturnValue(
        Math.round(rect.width)
      )
      vi.spyOn(container, 'clientHeight', 'get').mockReturnValue(
        Math.round(rect.height)
      )
      state.camera = new PerspectiveCamera()
      const canvas = gpu.renderer.domElement
      vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(rect)
      const target = new CanvasTarget(canvas)
      Object.assign(gpu.renderer, {
        getPixelRatio: () => target.getPixelRatio(),
        setDrawingBufferSize: target.setDrawingBufferSize.bind(target),
      })
      const dimensions = () => [canvas.width, canvas.height]
      expect(renderer.readFrame(dimensions)).toEqual(expected)
      expect(
        renderer.readFrame(dimensions, { width: 300, height: 150 })
      ).toEqual([300, 150])
      expect(dimensions()).toEqual(expected)
      renderer.dispose()
    }
  )

  it.each([true, false])(
    'limits projected face lookups after filtering visibility (%s)',
    async (visible) => {
      const { renderer, state, gpu } = fixture()
      const camera = new PerspectiveCamera(45, 1, 0.1, 100)
      camera.position.z = 10
      state.camera = camera
      state.currentModel = new Group()
      // As after the depth bias: the faces are merged, so they can be picked.
      state.drawnFaces = buildDrawnFaces([])
      state.loadedSceneGeneration = 0
      vi.spyOn(
        gpu.renderer.domElement,
        'getBoundingClientRect'
      ).mockReturnValue(new DOMRect(0, 0, 800, 800))
      const geometry = new BufferGeometry()
      geometry.setAttribute(
        'position',
        new Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 0, 2, 0], 3)
      )
      geometry.setAttribute(
        'instanceStart',
        new Float32BufferAttribute([-1, 0, 0], 3)
      )
      geometry.setAttribute(
        'instanceEnd',
        new Float32BufferAttribute([1, 0, 0], 3)
      )
      const edge = new Mesh(geometry)
      edge.userData.edgeUuid = 'edge'
      const faces = Array.from({ length: 4 }, () => new Mesh(geometry))
      state.targetsByEntityId.set('edge', [edge])
      faces.forEach((face, index) => {
        state.targetsByEntityId.set(`face-${index}`, [face])
      })
      faces[2].userData.isSketchRegion = true
      const hits = [null, faces[1], null, faces[3]]
      gpu.integerIdPicker.pick.mockResolvedValueOnce({
        target: edge,
        stale: false,
      })
      for (const target of hits) {
        gpu.integerIdPicker.pick.mockResolvedValueOnce({ target, stale: false })
      }
      const all = await renderer.getProjectedEntities()
      expect(all).toHaveLength(5)
      expect(gpu.integerIdPicker.pick).toHaveBeenCalledTimes(5)

      gpu.integerIdPicker.pick.mockClear()
      for (const target of hits) {
        gpu.integerIdPicker.pick.mockResolvedValueOnce({ target, stale: false })
      }
      const filtered = await renderer.getProjectedEntities({
        kind: 'face',
        visible,
        limit: 1,
      })
      expect(filtered).toEqual(
        all
          .filter(
            (entity) => entity.kind !== 'edge' && entity.visible === visible
          )
          .slice(0, 1)
      )
      expect(gpu.integerIdPicker.pick).toHaveBeenCalledTimes(visible ? 2 : 1)
      gpu.integerIdPicker.pick.mockReset()
      gpu.integerIdPicker.pick.mockResolvedValue({
        target: faces[3],
        stale: false,
      })
      expect(
        await renderer.getProjectedEntities({
          kind: 'bodyFace',
          id: 'face-3',
          visible: true,
          limit: 1,
        })
      ).toEqual([all[4]])
      expect(gpu.integerIdPicker.pick).toHaveBeenCalledTimes(1)
      gpu.integerIdPicker.pick.mockResolvedValue({ target: null, stale: false })
      expect(
        await renderer.getProjectedEntities({
          kind: 'sketchFace',
          visible: false,
          limit: 1,
        })
      ).toEqual([all[3]])
      gpu.integerIdPicker.pick.mockClear()
      expect(await renderer.getProjectedEntities({ limit: 0 })).toEqual([])
      expect(gpu.integerIdPicker.pick).not.toHaveBeenCalled()
      renderer.dispose()
      geometry.dispose()
    }
  )

  function planeFixture(id = 'plane-xy', f = fixture()) {
    const {
      planeRenderer: planes,
      integerIdPicker: picker,
      selectionHighlightRenderer: highlights,
    } = f.gpu
    planes.updateDefaultPlanes(f.manager.rustContext.defaultPlanes)
    planes.updateOffsetPlanes(new Map([['offset', offsetPlane()]]))
    const targets = planes.planes.get(id)?.meshes
    const target = targets?.[0]
    if (!targets || !target) throw new Error('Missing plane mesh')
    picker.pick.mockResolvedValue({ target, stale: false })
    const setDefaultVisibility = vi.spyOn(planes, 'setDefaultVisibility')
    f.state.camera = new PerspectiveCamera()
    f.state.pointerOverCanvas = true
    f.renderer.setPickingEnabled(true)
    const pick = (click = false) =>
      f.state.handleLocalSelectionCommand(
        {
          type: 'modeling_cmd_req',
          cmd_id: 'pick-request',
          cmd: click
            ? {
                type: 'query_entity_type_with_point',
                selected_at_window: { x: 10, y: 20 },
                selection_type: 'add',
              }
            : {
                type: 'highlight_set_entity',
                selected_at_window: { x: 10, y: 20 },
              },
        },
        { streamDimensions: { width: 800, height: 600 } }
      )
    const defaultTargets = [...planes.planes.values()]
      .filter((plane) => plane.defaultPlane)
      .flatMap(({ meshes }) => meshes)
    return {
      ...f,
      target,
      targets,
      defaultTargets,
      picker,
      highlights,
      pick,
      setDefaultVisibility,
    }
  }

  it('declines the selection filter synchronously so it cannot clear a later selection', () => {
    const f = planeFixture()
    try {
      const result = f.state.handleLocalSelectionCommand(
        {
          type: 'modeling_cmd_req',
          cmd_id: 'filter',
          cmd: {
            type: 'set_selection_filter',
            filter: [...defaultSelectionFilter],
          },
        },
        { streamDimensions: { width: 800, height: 600 } }
      )
      expect(result).toBeNull()
    } finally {
      f.renderer.dispose()
    }
  })

  it('lets the new picking adapter use the existing local GPU handler through ConnectionManager', async () => {
    const f = planeFixture()
    const commands = new ConnectionManager({
      settingsActor: {} as SettingsActorType,
    })
    commands.streamDimensions = { width: 800, height: 600 }
    const release = commands.setLocalSelectionCommandHandler(
      f.state.handleLocalSelectionCommand
    )
    const canvas = document.createElement('canvas')
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(100, 50, 400, 300)
    )
    try {
      const adapter = sceneSelectionAdapter(commands, canvas)
      expect(await adapter.pick({ clientX: 200, clientY: 125 })).toEqual({
        reference: { type: 'plane', plane_id: 'plane-xy' },
      })
      expect(f.picker.pick).toHaveBeenCalledWith(
        expect.objectContaining({
          x: 200,
          y: 150,
          streamWidth: 800,
          streamHeight: 600,
        })
      )
      expect(commands.connection).toBeUndefined()
    } finally {
      release()
      f.renderer.dispose()
    }
  })

  it.each(['plane-xy', 'offset'])(
    'maps %s hits and selection to the same hover/click/highlight path',
    async (id) => {
      const f = planeFixture(id)
      expect((await f.pick())?.unreliableModelingResponse).toEqual({
        type: 'highlight_set_entity',
        data: { entity_id: id },
      })
      expect(f.highlights.setHover).toHaveBeenLastCalledWith(f.targets)
      const result = await f.pick(true)
      expect(result?.modelingResponse).toEqual({
        type: 'query_entity_type_with_point',
        data: { reference: { type: 'plane', plane_id: id } },
      })
      expect(result?.websocketResponse).toMatchObject({
        success: true,
        request_id: 'pick-request',
      })
      const engineSelects = (entity_ids: string[]) =>
        f.manager.engineCommandManager.sendSceneCommand.mockResolvedValue({
          resp: {
            type: 'modeling',
            data: {
              modeling_response: { type: 'select_get', data: { entity_ids } },
            },
          },
        })
      engineSelects([id])
      await f.state.syncSelectionFromEngine()
      expect(f.highlights.setSelection).toHaveBeenLastCalledWith(f.targets)
      engineSelects([])
      await f.state.syncSelectionFromEngine()
      expect(f.highlights.setSelection).toHaveBeenLastCalledWith([])
      f.renderer.dispose()
    }
  )

  it('does not pick while dragging, in sketch editing, or outside the canvas', async () => {
    const f = planeFixture()
    f.manager.sceneInfra.camControls.isDragging = true
    await f.pick()
    await f.pick(true)
    f.manager.sceneInfra.camControls.isDragging = false
    f.manager.sceneInfra.camControls.wasDragging = true
    await f.pick(true)
    f.renderer.setPickingEnabled(false)
    await f.pick()
    f.renderer.setPickingEnabled(true)
    f.state.pointerOverCanvas = false
    await f.pick()
    expect(f.picker.pick).not.toHaveBeenCalled()
    f.renderer.dispose()
  })

  it('ignores stale GPU results and returns an empty selection for a miss', async () => {
    const f = planeFixture()
    f.picker.pick.mockResolvedValueOnce({
      target: f.target,
      stale: true,
    })
    expect(await f.pick()).toEqual({})
    f.picker.pick.mockResolvedValueOnce({
      target: null,
      stale: false,
    })
    expect((await f.pick(true))?.modelingResponse).toEqual({
      type: 'query_entity_type_with_point',
      data: { reference: undefined },
    })
    f.renderer.dispose()
  })

  it.each<[EntityType[], boolean]>([
    [['object'], true],
    [['curve'], true],
    [['edge'], false],
    [['solid3d'], false],
    [['face', 'object'], false],
  ])('includes standalone curves for filter %j: %s', (filter, included) => {
    const f = fixture()
    f.state.currentModel = new Group()
    f.manager.selectionFilter.value = filter
    f.state.rebuildSelectionTargets()
    expect(f.gpu.integerIdPicker.setTargets.mock.lastCall?.[3]).toEqual(
      included
        ? { source: f.gpu.sketchLineRenderer.lines, targets: [] }
        : undefined
    )
    f.renderer.dispose()
  })

  function selectionFixture() {
    const f = planeFixture()
    const model = new Group()
    const face = new Mesh()
    face.userData.faceUuid = 'face'
    model.add(face)
    f.state.currentModel = model
    // As after the depth bias: the faces are merged, so they can be picked.
    f.state.drawnFaces = buildDrawnFaces([face])
    f.state.loadedSceneGeneration = f.manager.engineSceneGenerationSignal.value
    f.state.rebuildSelectionTargets()
    f.picker.pick.mockResolvedValue({ target: face, stale: false })
    return { ...f, face }
  }

  it('centers a selected sweep on its rendered faces before any body pick', async () => {
    const f = selectionFixture()
    f.face.geometry.setAttribute(
      'position',
      new Float32BufferAttribute([0, 0, 1, 1, 0, 1, 0, 1, 1], 3)
    )
    f.manager.engineCommandManager.sendSceneCommand.mockResolvedValue({
      resp: {
        type: 'modeling',
        data: {
          modeling_response: {
            type: 'select_get',
            data: { entity_ids: ['triangle'] },
          },
        },
      },
    })
    await f.state.syncSelectionFromEngine()
    expect(f.renderer.getSelectionBounds()?.getCenter(new Vector3())).toEqual(
      new Vector3(500, -1000, 500)
    )
    f.renderer.dispose()
  })

  it.each([
    { faces: { side_faces: [] }, expected: { entity_id: 'surface-edge' } },
    { faces: { side_faces: ['side'] }, expected: {} },
    { faces: { side_faces: [], end_faces: ['end'] }, expected: {} },
  ])(
    'returns the picked edge ID only without face IDs ($faces)',
    async ({ faces, expected }) => {
      const f = selectionFixture()
      f.manager.selectionFilter.value = ['edge']
      const edge = new Mesh()
      edge.userData.edgeUuid = 'surface-edge'
      f.picker.pick.mockResolvedValue({ target: edge, stale: false })
      const reference = { type: 'edge', ...faces }
      f.manager.engineCommandManager.sendSceneCommand.mockResolvedValue({
        resp: {
          type: 'modeling',
          data: {
            modeling_response: {
              type: 'query_entity_type',
              data: { reference },
            },
          },
        },
      })
      expect((await f.pick(true))?.modelingResponse?.data).toStrictEqual({
        reference,
        ...expected,
      })
      f.renderer.dispose()
    }
  )

  it('ignores picks until the faces are merged', async () => {
    const f = selectionFixture()
    f.state.drawnFaces = null
    expect(await f.pick()).toEqual({})
    expect(await f.pick(true)).toEqual({})
    expect(f.picker.pick).not.toHaveBeenCalled()
    f.renderer.dispose()
  })

  it.each<EntityType>(['solid3d', 'object'])(
    'hovers the face without the engine but clicks select its body with the %s filter',
    async (type) => {
      const f = selectionFixture()
      f.manager.selectionFilter.value = [type]
      expect((await f.pick())?.unreliableModelingResponse?.data.entity_id).toBe(
        'face'
      )
      expect(
        f.manager.engineCommandManager.sendSceneCommand
      ).not.toHaveBeenCalled()
      f.manager.engineCommandManager.sendSceneCommand.mockResolvedValue({
        resp: {
          type: 'modeling',
          data: {
            modeling_response: {
              type: 'query_entity_type',
              data: {
                reference: {
                  type: 'face',
                  face_id: 'face',
                  topology_fallback: { parent_id: 'body', primitive_index: 0 },
                },
              },
            },
          },
        },
      })
      expect((await f.pick(true))?.modelingResponse?.data.reference).toEqual({
        type: 'solid3d',
        solid3d_id: 'body',
      })
      f.renderer.dispose()
    }
  )

  it('fits orthographic depth before a pick that arrives ahead of the next frame', async () => {
    const f = planeFixture()
    const camera = new OrthographicCamera(-16, 16, 16, -16, -10000, 10000)
    camera.position.set(0, 30, 0)
    camera.up.set(0, 0, -1)
    camera.lookAt(0, 0, 0)
    f.state.camera = camera
    // scheduleRender is mocked: the pointer event arrives before the queued
    // animation frame can prepare the camera used by the visible render.
    f.picker.pick.mockImplementationOnce(async () => {
      expect(camera.near).toBeGreaterThan(0)
      expect(camera.far).toBeLessThan(100)
      return { target: null, stale: false }
    })
    await f.pick()
    const invalidations = f.picker.invalidate.mock.calls.length
    await f.pick()
    expect(f.picker.invalidate).toHaveBeenCalledTimes(invalidations)
  })

  it('uses the view requested during loading on the first draw and retains it on a cache hit', async () => {
    const f = fixture()
    const viewRenderer = signal<LocalViewRenderer>()
    const selected = { body: true, sketch: false }
    let active: Record<string, boolean> | undefined
    const glb = Promise.withResolvers<ModelingAppFile[]>()
    Object.assign(f.host, { viewRenderer })
    f.host.hasNamedViews = () => true
    f.host.defaultView = () => ({ body: false })
    f.host.activeViewVisibility = () => active
    f.manager.rustContext.export.mockReturnValueOnce(glb.promise)
    try {
      f.done()
      expect(viewRenderer.peek()).toBeUndefined()
      active = selected
      glb.resolve([triangleGlb(true)])
      await f.renderer.modelLoadSettled
      expect(viewRenderer.peek()).toBe(f.renderer)
      expect(f.state.drawnFaces?.faces).toEqual([])
      await f.renderer.setViewVisibility(selected)
      expect(buildDrawnFaces).toHaveBeenCalledOnce()

      f.manager.isExecutingSignal.value = true
      expect(viewRenderer.peek()).toBeUndefined()
      // Wasm returns a new visibility record even when the engine reuses the scene.
      active = { sketch: false, body: true }
      f.done(true, false)
      expect(viewRenderer.peek()).toBe(f.renderer)
      await f.renderer.setViewVisibility(active)
      expect(buildDrawnFaces).toHaveBeenCalledOnce()
      expect(f.gpu.edgeRenderer.buildEdges).toHaveBeenCalledOnce()
      expect(f.gpu.sketchLineRenderer.buildEdges).toHaveBeenCalledOnce()
      expect(f.gpu.mbdRenderer.update).toHaveBeenCalledOnce()
      expect(f.state.drawnFaces?.faces).toEqual([])
      expect(f.manager.rustContext.export).toHaveBeenCalledOnce()

      // A new scene still needs its first draw with the same visibility.
      f.manager.rustContext.export.mockResolvedValueOnce([triangleGlb(true)])
      f.done()
      await f.renderer.modelLoadSettled
      expect(buildDrawnFaces).toHaveBeenCalledTimes(2)
      expect(f.state.drawnFaces?.faces).toEqual([])
    } finally {
      f.renderer.dispose()
    }
    expect(viewRenderer.peek()).toBeUndefined()
  })

  it('filters the first frame and reuses the GLB for subsequent views', async () => {
    const f = planeFixture()
    const hidden = { body: true }
    f.host.hasNamedViews = () => true
    f.host.defaultView = () => hidden
    const exportModel = vi
      .fn<typeof f.host.exportModel>()
      .mockResolvedValue([triangleGlb(true)])
    f.host.exportModel = exportModel
    f.renderer.setDefaultPlaneVisibility({ xy: false, xz: false, yz: false })
    try {
      f.done()
      await f.renderer.modelLoadSettled
      expect(exportModel.mock.calls[0][1]).toEqual({
        includeNamedViewGeometry: true,
      })
      const face = f.state.currentModel?.children[0]
      if (!(face instanceof Mesh)) throw new Error('Missing face')
      const dispose = vi.spyOn(face.geometry, 'dispose')
      expect(vi.mocked(buildDrawnFaces).mock.calls[0][0]).toEqual([])
      expect(f.state.targetsByEntityId.has('face')).toBe(false)
      expect(f.renderer.getFitBounds()).toBeUndefined()
      expect(f.highlights.setTargets.mock.lastCall?.[0]).not.toContain(face)
      expect(f.gpu.mbdRenderer.update).toHaveBeenLastCalledWith(
        f.manager.artifactGraph,
        hidden
      )

      await f.renderer.setViewVisibility({ body: false })
      expect(f.state.drawnFaces?.faces).toEqual([face])
      expect(f.state.targetsByEntityId.get('face')).toEqual([face])
      expect(f.highlights.setTargets.mock.lastCall?.[0]).toContain(face)
      expect(f.renderer.getFitBounds()?.max.x).toBe(1000)
      const pick = Promise.withResolvers<{ target: Mesh; stale: boolean }>()
      f.picker.pick.mockReturnValueOnce(pick.promise)
      const pending = f.pick(true)
      await f.renderer.setViewVisibility(hidden)
      pick.resolve({ target: face, stale: false })
      expect(await pending).toEqual({})
      expect(
        f.manager.engineCommandManager.sendSceneCommand
      ).not.toHaveBeenCalled()
      expect(f.state.drawnFaces?.faces).toEqual([])
      expect(f.renderer.getFitBounds()).toBeUndefined()
      f.manager.selectionFilter.value = ['face']
      expect(f.state.targetsByEntityId.has('face')).toBe(false)
      expect(exportModel).toHaveBeenCalledOnce()
      expect(dispose).not.toHaveBeenCalled()

      f.host.hasNamedViews = () => false
      f.done()
      await f.renderer.modelLoadSettled
      expect(dispose).toHaveBeenCalledOnce()
      expect(exportModel.mock.calls[1][1]).toEqual({
        includeNamedViewGeometry: false,
      })
      await f.renderer.setViewVisibility(hidden)
      expect(f.state.drawnFaces?.faces).toHaveLength(1)
    } finally {
      f.renderer.dispose()
    }
  })

  it('merges the faces after the depth bias, without ever drawing them one by one', async () => {
    const f = fixture()
    f.done()
    await f.renderer.modelLoadSettled
    const model = f.state.currentModel
    const face = model?.children[0]
    if (!model || !(face instanceof Mesh)) {
      throw new Error('Missing face')
    }
    // The bias gives coplanar faces their own materials, which the batches
    // are made by.
    expect(
      vi.mocked(applyFaceDepthBias).mock.invocationCallOrder[0]
    ).toBeLessThan(vi.mocked(buildDrawnFaces).mock.invocationCallOrder[0])
    expect(f.gpu.scene.children).not.toContain(model)
    const drawn = f.state.drawnFaces
    expect(drawn?.faces).toEqual([face])
    // The picker draws the merged faces, and is never given one on its own.
    expect(f.gpu.integerIdPicker.setTargets.mock.lastCall?.[4]).toMatchObject({
      drawn,
    })
    for (const [targets] of f.gpu.integerIdPicker.setTargets.mock.calls) {
      expect(targets).not.toContain(face)
    }
    expect(f.renderer.isModelSettled).toBe(true)
    f.renderer.dispose()
  })

  it("isn't settled while an execution runs", async () => {
    const f = fixture()
    f.done()
    await f.renderer.modelLoadSettled
    expect(f.renderer.isModelSettled).toBe(true)
    f.manager.isExecutingSignal.value = true
    expect(f.renderer.isModelSettled).toBe(false)
    f.done(true, false)
    expect(f.renderer.isModelSettled).toBe(true)
    f.renderer.dispose()
  })

  it('merges the faces when the depth bias fails', async () => {
    vi.mocked(applyFaceDepthBias).mockImplementationOnce(() => {
      throw new Error('Depth bias failed')
    })
    const f = fixture()
    f.done()
    await f.renderer.modelLoadSettled
    expect(f.gpu.scene.children).not.toContain(f.state.currentModel)
    expect(f.state.drawnFaces).not.toBeNull()
    expect(reportRejection).toHaveBeenCalledWith(new Error('Depth bias failed'))
    f.renderer.dispose()
  })

  it('draws the faces one by one when merging them fails', async () => {
    vi.mocked(buildDrawnFaces).mockImplementationOnce(() => {
      throw new Error('Out of memory')
    })
    const f = fixture()
    f.done()
    await vi.waitFor(() =>
      expect(reportRejection).toHaveBeenCalledWith(new Error('Out of memory'))
    )
    expect(f.gpu.scene.children).toContain(f.state.currentModel)
    expect(f.state.drawnFaces).toBeNull()
    f.renderer.dispose()
  })

  it.each([false, true])(
    'loads standard geometry/materials with a partial buffer view: %s',
    async (partialView) => {
      const f = fixture()
      if (partialView) {
        const file = triangleGlb()
        const padded = new Uint8Array(file.contents.length + 2)
        padded.set(file.contents, 1)
        f.manager.rustContext.export.mockResolvedValue([
          { ...file, contents: padded.subarray(1, -1) },
        ])
      }
      f.manager.isExecutingSignal.value = true
      expect(f.manager.rustContext.export).not.toHaveBeenCalled()
      f.done()
      await f.renderer.modelLoadSettled
      expect(f.manager.engineCommandManager.sendCommand).not.toHaveBeenCalled()
      expect(f.manager.rustContext.export).toHaveBeenCalledExactlyOnceWith(
        {
          type: 'gltf',
          storage: 'binary',
          presentation: 'compact',
          tessellation: { mode: 'visual' },
          extras: ['geometry_uuids', 'sketches', 'regions'],
        },
        { settings: { modeling: { base_unit: 'mm' } } }
      )
      const mesh = f.state.currentModel?.children[0]
      expect(mesh).toBeInstanceOf(Mesh)
      if (!(mesh instanceof Mesh)) throw new Error('Missing mesh')
      expect(mesh.geometry.getAttribute('position').count).toBe(3)
      expect(mesh.material).toBeInstanceOf(MeshStandardNodeMaterial)
      expect(mesh.material.metalness).toBe(0.3)
      expect(mesh.material.roughness).toBe(0.4)
      expect(resetCameraPosition).toHaveBeenCalledExactlyOnceWith({
        sceneInfra: f.manager.sceneInfra,
        settingsActor: f.manager.systemDeps.settings,
      })
      expect(f.onModelLoadSettled).toHaveBeenCalledExactlyOnceWith(true)
      f.renderer.dispose()
    }
  )

  it('frames the first geometry after opening an empty document, then preserves the camera on edits', async () => {
    const f = fixture()
    try {
      const graph = new Map(f.manager.artifactGraph)
      f.manager.artifactGraph.clear()
      f.done()
      await vi.waitFor(() =>
        expect(f.renderer.isLoadedSceneCurrent()).toBe(true)
      )
      expect(resetCameraPosition).not.toHaveBeenCalled()
      for (const [id, artifact] of graph)
        f.manager.artifactGraph.set(id, artifact)
      f.done()
      await vi.waitFor(() =>
        expect(f.renderer.isLoadedSceneCurrent()).toBe(true)
      )
      expect(resetCameraPosition).toHaveBeenCalledOnce()
      f.done()
      await vi.waitFor(() =>
        expect(f.renderer.isLoadedSceneCurrent()).toBe(true)
      )
      expect(resetCameraPosition).toHaveBeenCalledOnce()
    } finally {
      f.renderer.dispose()
    }
  })

  it('reports the new model only after camera framing finishes', async () => {
    const framingCamera = signal(false)
    const f = fixture(undefined, undefined, undefined, framingCamera)
    const framing = Promise.withResolvers<undefined>()
    vi.mocked(resetCameraPosition).mockReturnValueOnce(framing.promise)
    try {
      f.done()
      await vi.waitFor(() => expect(resetCameraPosition).toHaveBeenCalledOnce())
      expect(f.onModelLoadSettled).not.toHaveBeenCalled()
      expect(framingCamera.peek()).toBe(true)
      framing.resolve(undefined)
      await f.renderer.modelLoadSettled
      expect(f.onModelLoadSettled).toHaveBeenCalledExactlyOnceWith(true)
      expect(framingCamera.peek()).toBe(false)
    } finally {
      framing.resolve(undefined)
      f.renderer.dispose()
    }
  })

  it('keeps the scene camera when a local presentation is recreated, while allowing explicit resets', async () => {
    const claimInitialCameraFrame = vi
      .fn()
      .mockReturnValueOnce(true)
      .mockReturnValue(false)
    const camera = new PerspectiveCamera(45, 1, 0.1, 10000)
    const first = fixture(camera, claimInitialCameraFrame)
    first.done()
    await first.renderer.modelLoadSettled
    expect(first.renderer.isLoadedSceneCurrent()).toBe(true)
    expect(resetCameraPosition).toHaveBeenCalledOnce()
    first.renderer.dispose()

    const reattached = fixture(camera, claimInitialCameraFrame)
    camera.position.set(10, 20, 30)
    reattached.done()
    await reattached.renderer.modelLoadSettled
    expect(reattached.renderer.isLoadedSceneCurrent()).toBe(true)
    expect(resetCameraPosition).toHaveBeenCalledOnce()
    expect(
      reattached.manager.sceneInfra.camControls.zoomToFit
    ).not.toHaveBeenCalled()
    expect(camera.position.toArray()).toEqual([10, 20, 30])
    reattached.renderer.resetCameraAfterModelLoad()
    expect(resetCameraPosition).toHaveBeenCalledTimes(2)
    reattached.renderer.dispose()
  })

  it('retains reset requests across failed loads and consumes initial framing only once', async () => {
    const claimInitialCameraFrame = vi.fn(() => false)
    const f = fixture(
      new PerspectiveCamera(45, 1, 0.1, 10000),
      claimInitialCameraFrame
    )
    try {
      f.renderer.resetCameraAfterModelLoad()
      f.manager.isExecutingSignal.value = true
      f.done(false)
      expect(resetCameraPosition).not.toHaveBeenCalled()
      expect(claimInitialCameraFrame).not.toHaveBeenCalled()
      f.manager.isExecutingSignal.value = true
      f.done()
      await f.renderer.modelLoadSettled
      expect(resetCameraPosition).toHaveBeenCalledOnce()
      expect(claimInitialCameraFrame).toHaveBeenCalledOnce()

      f.manager.isExecutingSignal.value = true
      f.done(false)
      f.renderer.resetCameraAfterModelLoad()
      expect(resetCameraPosition).toHaveBeenCalledOnce()
      f.manager.isExecutingSignal.value = true
      f.done()
      await f.renderer.modelLoadSettled
      expect(resetCameraPosition).toHaveBeenCalledTimes(2)
      expect(claimInitialCameraFrame).toHaveBeenCalledOnce()

      f.manager.isExecutingSignal.value = true
      f.done()
      await f.renderer.modelLoadSettled
      expect(resetCameraPosition).toHaveBeenCalledTimes(2)
    } finally {
      f.renderer.dispose()
    }
  })

  it.each(['animation finishes', 'new execution starts'])(
    'removes the crossfade when the %s',
    async (reason) => {
      const f = fixture()
      const frame = document.createElement('canvas')
      const cancel = vi.fn()
      const animation = { cancel, onfinish: null as (() => void) | null }
      const animate = vi.fn(() => animation as unknown as Animation)
      frame.animate = animate
      vi.spyOn(f.state, 'capturePreviewFrame').mockReturnValue(frame)
      f.done()
      await f.renderer.modelLoadSettled
      expect(frame.parentElement).not.toBeNull()
      expect(animate).toHaveBeenCalledOnce()
      if (reason === 'animation finishes') {
        animation.onfinish?.()
      } else {
        f.manager.isExecutingSignal.value = true
      }
      expect(frame.parentElement).toBeNull()
      expect(cancel).toHaveBeenCalledOnce()
      f.renderer.dispose()
    }
  )

  it.each([true, false])(
    'fits the first model after manual zoom only when it is off-screen (in view: %s)',
    async (inView) => {
      const worker = stubPreviewWorker()
      const f = fixture()
      const { camControls } = f.manager.sceneInfra
      f.manager.path = '/another-file.kcl'
      f.manager.dispatchEvent(new Event('file-changed'))
      f.manager.isExecutingSignal.value = true
      camControls.zoomInteractionRevision += 1
      camControls.isBoxInView.mockReturnValue(inView)

      f.state.nextExecutionPreviewAt = 0
      f.manager.engineCommandManager.sendCommand.mockResolvedValue(
        nativeExportResponse()
      )
      await f.state.captureExecutionPreview(previewCheckpoint)
      worker.onmessage?.(previewWorkerResult(worker))
      expect(f.state.executionPreviewModel).not.toBeNull()
      expect(camControls.zoomToFit).not.toHaveBeenCalled()

      f.done()
      f.renderer.resetCameraAfterModelLoad({ respectManualInteraction: true })
      await f.renderer.modelLoadSettled
      expect(f.renderer.isLoadedSceneCurrent()).toBe(true)
      expect(resetCameraPosition).not.toHaveBeenCalled()
      expect(camControls.zoomToFit).toHaveBeenCalledTimes(inView ? 0 : 1)
      camControls.zoomToFit.mockClear()

      f.renderer.resetCameraAfterModelLoad()
      expect(resetCameraPosition).toHaveBeenCalledOnce()
      f.manager.isExecutingSignal.value = true
      f.done()
      await f.renderer.modelLoadSettled
      expect(camControls.zoomToFit).not.toHaveBeenCalled()
      f.renderer.dispose()
    }
  )

  it.each([false, true])(
    'resumes framing after a failed preview only if the user has not zoomed (manual zoom: %s)',
    async (manualZoom) => {
      const worker = stubPreviewWorker()
      const f = fixture()
      const { camControls } = f.manager.sceneInfra
      f.manager.engineCommandManager.sendCommand.mockResolvedValue(
        nativeExportResponse()
      )
      const showPreview = async () => {
        f.manager.isExecutingSignal.value = true
        f.state.nextExecutionPreviewAt = 0
        await f.state.captureExecutionPreview(previewCheckpoint)
        worker.onmessage?.(previewWorkerResult(worker))
        expect(f.state.executionPreviewModel).not.toBeNull()
      }
      try {
        await showPreview()
        expect(camControls.zoomToFit).toHaveBeenCalledOnce()
        f.done(false)
        expect(f.state.nativePreviewNotice?.textContent).toBe(
          'Preview only · model update failed'
        )
        if (manualZoom) camControls.zoomInteractionRevision += 1
        camControls.zoomToFit.mockClear()

        await showPreview()
        f.done()
        await f.renderer.modelLoadSettled
        expect(f.renderer.isLoadedSceneCurrent()).toBe(true)
        expect(camControls.zoomToFit).toHaveBeenCalledTimes(manualZoom ? 0 : 2)
      } finally {
        f.renderer.dispose()
      }
    }
  )

  it('includes callouts in the first fit after their layout finishes', async () => {
    const f = fixture()
    const callout = new Box3(new Vector3(2, 3, 4), new Vector3(3, 5, 6))
    const layout = Promise.withResolvers<undefined>()
    let openingBounds: Box3 | undefined
    f.gpu.mbdRenderer.update.mockImplementationOnce(async () => {
      await layout.promise
      f.gpu.mbdRenderer.getVisibleBounds.mockReturnValue(callout)
    })
    vi.mocked(resetCameraPosition).mockImplementationOnce(async () => {
      openingBounds = f.renderer.getFitBounds()
    })
    try {
      f.done()
      await vi.waitFor(() =>
        expect(f.gpu.mbdRenderer.update).toHaveBeenCalledOnce()
      )
      layout.resolve(undefined)
      await f.renderer.modelLoadSettled
      expect(resetCameraPosition).toHaveBeenCalledOnce()
      expect(openingBounds?.containsPoint(new Vector3(3000, -6000, 5000))).toBe(
        true
      )
    } finally {
      layout.resolve(undefined)
      f.renderer.dispose()
    }
  })

  it('frames visible callouts in camera coordinates and excludes them from execution previews', async () => {
    const f = fixture()
    try {
      f.done()
      await f.renderer.modelLoadSettled
      f.renderer.setDefaultPlaneVisibility({ xy: false, xz: false, yz: false })
      const model = f.renderer.getFitBounds()
      if (!model) throw new Error('Missing model bounds')
      const callout = new Box3(new Vector3(2, 3, 4), new Vector3(3, 5, 6))
      f.gpu.mbdRenderer.getVisibleBounds.mockReturnValue(callout)
      const expected = new Box3(
        new Vector3(2000, -6000, 3000),
        new Vector3(3000, -4000, 5000)
      )
      expect(model.containsBox(expected)).toBe(false)
      expect(f.renderer.getFitBounds()).toEqual(model.clone().union(expected))
      f.state.executionPreviewModel = new Group()
      expect(f.renderer.getFitBounds()).toBeUndefined()
    } finally {
      f.renderer.dispose()
    }
  })

  it('keeps planes in fit bounds until their visibility update follows the model load', async () => {
    const f = fixture()
    f.gpu.planeRenderer.updateDefaultPlanes(f.manager.rustContext.defaultPlanes)
    f.done()
    await f.renderer.modelLoadSettled
    const model = f.state.currentModel
    if (!model) throw new Error('Missing model')
    model.scale.setScalar(0.001)

    const boundsWithPlanes = f.renderer.getFitBounds()
    expect(f.renderer.hasVisibleDefaultPlanes).toBe(true)
    f.renderer.setDefaultPlaneVisibility({ xy: false, xz: false, yz: false })
    expect(f.renderer.hasVisibleDefaultPlanes).toBe(false)
    const modelBounds = f.renderer.getFitBounds()
    expect(modelBounds?.getSize(new Vector3()).length()).toBeLessThan(
      boundsWithPlanes?.getSize(new Vector3()).length() ?? 0
    )
    f.renderer.dispose()
  })

  const previewCheckpoint: EngineCommand = {
    type: 'modeling_cmd_req',
    cmd_id: 'extrude',
    cmd: { type: 'extrude', target: 'profile', distance: 5 },
  }

  it('ignores tessellation from a replaced connection and accepts its successor', async () => {
    const worker = stubPreviewWorker()
    const f = fixture()
    const commands = f.manager.engineCommandManager
    commands.sendCommand.mockResolvedValue(nativeExportResponse())
    f.manager.isExecutingSignal.value = true
    Object.assign(commands, { connection: { id: 'original' } })
    f.state.nextExecutionPreviewAt = 0
    await f.state.captureExecutionPreview(previewCheckpoint)
    Object.assign(commands, { connection: { id: 'replacement' } })
    worker.onmessage?.(previewWorkerResult(worker))
    expect(f.state.executionPreviewModel).toBeNull()
    f.state.nextExecutionPreviewAt = 0
    await f.state.captureExecutionPreview(previewCheckpoint)
    worker.onmessage?.(previewWorkerResult(worker))
    expect(f.state.executionPreviewModel).not.toBeNull()
    f.renderer.dispose()
  })

  it('stops requesting previews when Engine rejects the request type, then retries after reconnect', async () => {
    const worker = stubPreviewWorker()
    const f = fixture()
    const manager = f.manager.engineCommandManager
    Object.assign(manager, { connection: { id: 'old' } })
    manager.sendCommand.mockImplementationOnce((requestId: string) =>
      Promise.reject([
        {
          success: false,
          request_id: requestId,
          errors: [
            {
              error_code: 'invalid_json',
              message: 'unknown variant `preview_export`',
            },
          ],
        },
      ])
    )
    f.manager.isExecutingSignal.value = true
    f.state.nextExecutionPreviewAt = 0
    await f.state.captureExecutionPreview(previewCheckpoint)
    expect(worker.postMessage).not.toHaveBeenCalled()

    f.done()
    expect(f.manager.rustContext.export).toHaveBeenCalledOnce()
    await f.renderer.modelLoadSettled
    f.manager.isExecutingSignal.value = true
    f.state.nextExecutionPreviewAt = 0
    await f.state.captureExecutionPreview(previewCheckpoint)
    expect(manager.sendCommand).toHaveBeenCalledOnce()

    Object.assign(manager, { connection: { id: 'replacement' } })
    manager.sendCommand.mockResolvedValue(nativeExportResponse())
    await f.state.captureExecutionPreview(previewCheckpoint)
    expect(manager.sendCommand).toHaveBeenCalledTimes(2)
    expect(worker.postMessage).toHaveBeenCalledOnce()
    f.renderer.dispose()
  })

  it.each([
    {
      type: 'modeling_cmd_batch_req',
      batch_id: 'mixed',
      requests: [
        { cmd_id: 'select', cmd: { type: 'select_clear' } },
        { cmd_id: previewCheckpoint.cmd_id, cmd: previewCheckpoint.cmd },
      ],
      responses: true,
    },
    {
      type: 'modeling_cmd_req',
      cmd_id: 'move',
      cmd: {
        type: 'set_object_transform',
        object_id: 'body',
        transforms: [
          { translate: { property: { x: 5, y: 0, z: 0 }, set: true } },
        ],
      },
    },
    {
      type: 'modeling_cmd_req',
      cmd_id: 'delete-face',
      cmd: {
        type: 'entity_delete_children',
        entity_id: 'body',
        child_entity_ids: ['face'],
      },
    },
    {
      type: 'modeling_cmd_req',
      cmd_id: 'join',
      cmd: {
        type: 'solid3d_multi_join',
        object_ids: ['first', 'second'],
        tolerance: 0.01,
      },
    },
    {
      type: 'modeling_cmd_req',
      cmd_id: 'twist',
      cmd: {
        type: 'twist_extrude',
        target: 'profile',
        distance: 10,
        center_2d: { x: 0, y: 0 },
        total_rotation_angle: { unit: 'degrees', value: 45 },
        angle_step_size: { unit: 'degrees', value: 15 },
        tolerance: 0.01,
        body_type: 'solid',
      },
    },
  ] satisfies EngineCommand[])(
    'captures geometry changes for $type (case %#) and skips selection-only commands',
    async (command) => {
      const worker = stubPreviewWorker()
      const f = fixture()
      try {
        f.manager.isExecutingSignal.value = true
        f.state.nextExecutionPreviewAt = 0
        const send = f.manager.engineCommandManager.sendCommand
        send.mockResolvedValue(nativeExportResponse())
        await f.state.captureExecutionPreview({
          type: 'modeling_cmd_req',
          cmd_id: 'select',
          cmd: { type: 'select_clear' },
        })
        expect(send).not.toHaveBeenCalled()
        await f.state.captureExecutionPreview(command)
        expect(send).toHaveBeenCalledOnce()
        expect(worker.postMessage).toHaveBeenCalledOnce()
      } finally {
        f.renderer.dispose()
      }
    }
  )

  it('ignores a preview reply while the installed GLB is framing', async () => {
    const worker = stubPreviewWorker()
    const f = fixture()
    const framing = Promise.withResolvers<undefined>()
    const native = Promise.withResolvers<unknown[]>()
    vi.mocked(resetCameraPosition).mockReturnValueOnce(framing.promise)
    f.manager.engineCommandManager.sendCommand.mockReturnValue(native.promise)
    try {
      f.manager.isExecutingSignal.value = true
      f.state.nextExecutionPreviewAt = 0
      const capture = f.state.captureExecutionPreview(previewCheckpoint)
      expect(f.manager.engineCommandManager.sendCommand).toHaveBeenCalledOnce()
      f.done()
      await vi.waitFor(() => expect(resetCameraPosition).toHaveBeenCalledOnce())
      expect(f.state.currentModel).not.toBeNull()
      expect(f.renderer.isLoadedSceneCurrent()).toBe(false)
      native.resolve(nativeExportResponse())
      await capture
      expect(worker.postMessage).not.toHaveBeenCalled()
      expect(f.manager.engineCommandManager.sendCommand).toHaveBeenCalledOnce()
    } finally {
      framing.resolve(undefined)
      await f.renderer.modelLoadSettled
      f.renderer.dispose()
    }
  })

  it('keeps the native preview until final GLB replaces it and rejects late worker results', async () => {
    const worker = stubPreviewWorker()
    const framingCamera = signal(false)
    const f = fixture(undefined, undefined, undefined, framingCamera)
    const zoomToFit = f.manager.sceneInfra.camControls.zoomToFit
    const notifyFit = vi.fn(() => expect(framingCamera.peek()).toBe(true))
    zoomToFit.mockImplementationOnce(async ({ onFitFrame }) => {
      onFitFrame?.(notifyFit)
    })
    const finalExport = Promise.withResolvers<ModelingAppFile[] | undefined>()
    f.manager.rustContext.export.mockReturnValue(finalExport.promise)
    f.manager.engineCommandManager.sendCommand.mockResolvedValue(
      nativeExportResponse()
    )
    f.manager.isExecutingSignal.value = true
    f.state.nextExecutionPreviewAt = 0
    await f.state.captureExecutionPreview(previewCheckpoint)
    f.done()
    expect(worker.postMessage).toHaveBeenCalledOnce()
    expect(f.manager.engineCommandManager.sendCommand).toHaveBeenCalledOnce()
    const result = previewWorkerResult(worker)
    f.manager.sceneInfra.camControls.isDragging = true
    const onmessage = worker.onmessage
    if (!onmessage) throw new Error('Missing worker callback')
    onmessage(result)
    expect(
      f.manager.sceneInfra.camControls.zoomToFit
    ).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ padding: 0.1, duration: 0, minScaleChange: 0 })
    )
    expect(notifyFit).toHaveBeenCalledOnce()
    expect(framingCamera.peek()).toBe(false)
    expect(resetCameraPosition).not.toHaveBeenCalled()
    expect(f.manager.rustContext.export).toHaveBeenCalledOnce()
    expect(f.state.executionPreviewModel).not.toBeNull()
    expect(f.state.nativePreviewNotice?.textContent).toBe(
      'Preview · updating model…'
    )
    expect(f.onModelLoadSettled).not.toHaveBeenCalled()
    expect(f.renderer.isLoadedSceneCurrent()).toBe(false)
    const finalFit = Promise.withResolvers<undefined>()
    const finalFitStarted = Promise.withResolvers<undefined>()
    f.manager.sceneInfra.camControls.zoomToFit.mockImplementationOnce(
      ({ onFitFrame }) => {
        onFitFrame?.(notifyFit)
        finalFitStarted.resolve(undefined)
        return finalFit.promise
      }
    )
    finalExport.resolve([triangleGlb()])
    await finalFitStarted.promise
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(f.state.executionPreviewModel).toBeNull()
    expect(f.state.nativePreviewNotice).toBeNull()
    expect(f.manager.sceneInfra.camControls.zoomToFit).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        padding: 0.1,
        duration: 100,
        minScaleChange: 0.5,
      })
    )
    expect(notifyFit).toHaveBeenCalledTimes(2)
    expect(framingCamera.peek()).toBe(false)
    expect(f.onModelLoadSettled).not.toHaveBeenCalled()
    expect(f.renderer.isLoadedSceneCurrent()).toBe(false)
    finalFit.resolve(undefined)
    await f.renderer.modelLoadSettled
    expect(f.onModelLoadSettled).toHaveBeenCalledWith(true)
    onmessage(result)
    expect(f.state.executionPreviewModel).toBeNull()
    f.renderer.dispose()
  })

  it('keeps a preview visible and blocks picking after final export fails until recovery', async () => {
    const f = planeFixture()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const preview = new Group()
      f.state.executionPreviewModel = preview
      f.gpu.scene.add(preview)
      f.manager.rustContext.export.mockResolvedValueOnce(undefined)
      f.done()
      await f.renderer.modelLoadSettled
      expect(f.state.executionPreviewModel).toBe(preview)
      expect(f.state.nativePreviewNotice?.textContent).toContain('Preview only')
      expect(f.renderer.isLoadedSceneCurrent()).toBe(false)
      expect(f.onModelLoadSettled).toHaveBeenCalledWith(undefined)
      f.renderer.setPickingEnabled(true)
      expect(await f.pick(true)).toEqual({})
      expect(f.picker.pick).not.toHaveBeenCalled()

      f.manager.isExecutingSignal.value = true
      expect(f.state.nativePreviewNotice).toBeNull()
      expect(f.state.executionPreviewModel).toBeNull()
      f.done()
      await f.renderer.modelLoadSettled
      expect(await f.pick(true)).not.toEqual({})
      expect(f.picker.pick).toHaveBeenCalledOnce()
    } finally {
      f.renderer.dispose()
    }
  })

  it('coalesces deferred native checkpoints and cancels them on disposal', async () => {
    vi.useFakeTimers()
    const f = fixture()
    try {
      f.manager.isExecutingSignal.value = true
      f.state.nextExecutionPreviewAt = performance.now() + 100
      f.manager.engineCommandManager.sendCommand.mockResolvedValue([
        { success: true, resp: { type: 'export', data: { files: [] } } },
      ])
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      await f.state.captureExecutionPreview(previewCheckpoint)
      await f.state.captureExecutionPreview(previewCheckpoint)
      expect(f.manager.engineCommandManager.sendCommand).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(150)
      expect(f.manager.engineCommandManager.sendCommand).toHaveBeenCalledTimes(
        1
      )
      f.state.nativePreviewUnavailable = false
      f.state.nextExecutionPreviewAt = performance.now() + 100
      await f.state.captureExecutionPreview(previewCheckpoint)
      f.renderer.dispose()
      await vi.advanceTimersByTimeAsync(150)
      expect(f.manager.engineCommandManager.sendCommand).toHaveBeenCalledTimes(
        1
      )
    } finally {
      f.renderer.dispose()
      vi.useRealTimers()
    }
  })

  it('cancels a queued preview at the engine boundary while ZDS is still executing', async () => {
    vi.useFakeTimers()
    const f = fixture()
    const manager = f.manager as unknown as KclManager
    try {
      f.manager.isExecutingSignal.value = true
      f.state.nextExecutionPreviewAt = performance.now() + 100
      await f.state.captureExecutionPreview(previewCheckpoint)
      expect(manager.engineCommandManager.endExecutionPreview).toBeDefined()
      manager.engineCommandManager.endExecutionPreview?.()
      await vi.advanceTimersByTimeAsync(150)
      await f.state.captureExecutionPreview(previewCheckpoint)
      expect(f.manager.engineCommandManager.sendCommand).not.toHaveBeenCalled()

      f.manager.isExecutingSignal.value = false
      f.manager.isExecutingSignal.value = true
      f.state.nextExecutionPreviewAt = 0
      await f.state.captureExecutionPreview(previewCheckpoint)
      expect(f.manager.engineCommandManager.sendCommand).toHaveBeenCalledOnce()
    } finally {
      f.renderer.dispose()
      vi.useRealTimers()
    }
  })

  const emptySceneResponse = [
    {
      success: false,
      errors: [
        { error_code: 'bad_request', message: 'No visible solids to export' },
      ],
    },
  ]

  it('skips grid-only changes and continues requesting previews after empty scenes', async () => {
    const worker = stubPreviewWorker()
    const f = fixture()
    const send = f.manager.engineCommandManager.sendCommand
    f.manager.isExecutingSignal.value = true
    const grid: EngineCommand = {
      type: 'modeling_cmd_req',
      cmd_id: 'toggle-grid',
      cmd: {
        type: 'object_visible',
        object_id: 'cfa78409-653d-4c26-96f1-7c45fb784840',
        hidden: true,
      },
    }
    f.state.nextExecutionPreviewAt = 0
    await f.state.captureExecutionPreview(grid)
    expect(send).not.toHaveBeenCalled()

    for (let i = 0; i < 3; i++) {
      send.mockRejectedValueOnce(emptySceneResponse)
      f.state.nextExecutionPreviewAt = 0
      await f.state.captureExecutionPreview(previewCheckpoint)
    }
    expect(f.state.executionPreviewModel).toBeNull()
    expect(worker.postMessage).not.toHaveBeenCalled()

    send.mockResolvedValueOnce(nativeExportResponse())
    f.state.nextExecutionPreviewAt = 0
    await f.state.captureExecutionPreview(previewCheckpoint)
    expect(worker.postMessage).toHaveBeenCalledOnce()
    f.renderer.dispose()
  })

  it('clears the visible preview and keeps the worker when the last solid is hidden', async () => {
    const worker = stubPreviewWorker()
    const f = fixture()
    f.done()
    await f.renderer.modelLoadSettled
    const committed = f.state.currentModel
    f.manager.isExecutingSignal.value = true
    const send = f.manager.engineCommandManager.sendCommand
    send.mockResolvedValueOnce(nativeExportResponse())
    f.state.nextExecutionPreviewAt = 0
    await f.state.captureExecutionPreview(previewCheckpoint)
    worker.onmessage?.(previewWorkerResult(worker))
    const preview = f.state.executionPreviewModel
    expect(preview?.parent).toBe(f.gpu.scene)

    send.mockRejectedValueOnce(emptySceneResponse)
    f.state.nextExecutionPreviewAt = 0
    await f.state.captureExecutionPreview({
      type: 'modeling_cmd_req',
      cmd_id: 'hide-solid',
      cmd: { type: 'object_visible', object_id: 'solid', hidden: true },
    })
    expect(preview?.parent).toBeNull()
    expect(committed?.visible).toBe(false)
    const empty = f.state.executionPreviewModel as Mesh
    expect(empty.geometry.getAttribute('position').count).toBe(0)
    expect(worker.terminate).not.toHaveBeenCalled()
    expect(worker.postMessage).toHaveBeenCalledOnce()
    f.renderer.dispose()
  })

  it('stops requesting oversized previews until the next execution', async () => {
    const worker = stubPreviewWorker()
    const f = fixture()
    const send = f.manager.engineCommandManager.sendCommand
    f.manager.isExecutingSignal.value = true
    f.state.nextExecutionPreviewAt = 0
    send.mockRejectedValueOnce([
      { success: false, errors: [{ error_code: 'preview_too_large' }] },
    ])
    await f.state.captureExecutionPreview(previewCheckpoint)
    f.state.nextExecutionPreviewAt = 0
    await f.state.captureExecutionPreview(previewCheckpoint)
    expect(send).toHaveBeenCalledOnce()
    expect(worker.postMessage).not.toHaveBeenCalled()

    f.done()
    await f.renderer.modelLoadSettled
    expect(f.manager.rustContext.export).toHaveBeenCalledOnce()
    expect(send).toHaveBeenCalledOnce()

    f.manager.isExecutingSignal.value = true
    f.state.nextExecutionPreviewAt = 0
    await f.state.captureExecutionPreview(previewCheckpoint)
    expect(send).toHaveBeenCalledTimes(2)
    f.renderer.dispose()
  })

  it('bounds the native worker queue without blocking execution, captures beyond two previews, and drops stale results', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const worker = stubPreviewWorker()
    const f = fixture()
    expect(
      (f.manager as unknown as KclManager).engineCommandManager
        .executionBatchPreview
    ).toBe(f.state.captureExecutionPreview)
    f.manager.isExecutingSignal.value = true
    f.manager.engineCommandManager.sendCommand.mockResolvedValue(
      nativeExportResponse()
    )
    const disposals: ReturnType<typeof vi.spyOn>[] = []
    let result: MessageEvent<TessellationResponse> | undefined
    for (let i = 0; i < 3; i++) {
      f.state.nextExecutionPreviewAt = 0
      await f.state.captureExecutionPreview(previewCheckpoint)
      if (i === 0) {
        f.state.nextExecutionPreviewAt = 0
        await f.state.captureExecutionPreview(previewCheckpoint)
        expect(worker.postMessage).toHaveBeenCalledTimes(1)
      }
      const previous = f.state.executionPreviewModel
      result = previewWorkerResult(worker)
      worker.onmessage?.(result)
      const mesh = f.state.executionPreviewModel
      expect(mesh).not.toBe(previous)
      if (!(mesh instanceof Mesh)) throw new Error('Missing preview mesh')
      disposals.push(vi.spyOn(mesh.geometry, 'dispose'))
      disposals.push(
        vi.spyOn(mesh.material as MeshStandardNodeMaterial, 'dispose')
      )
    }
    expect(worker.postMessage).toHaveBeenCalledTimes(3)
    expect(
      f.manager.engineCommandManager.sendCommand.mock.calls[0][1].command
    ).toEqual({
      type: 'preview_export',
      compression: 'zstd',
      max_bytes: 32 * 1024 * 1024,
      request_id: expect.any(String),
    })
    const onmessage = worker.onmessage
    if (!onmessage || !result) throw new Error('Missing worker result')
    f.manager.isExecutingSignal.value = false
    f.manager.isExecutingSignal.value = true
    onmessage(result)
    expect(f.state.executionPreviewModel).toBeNull()
    f.renderer.dispose()
    for (const dispose of disposals) expect(dispose).toHaveBeenCalledOnce()
    expect(worker.terminate).toHaveBeenCalledOnce()
  })

  it.each([false, true])(
    'shares a project preview across two renderers (final already installed: %s)',
    async (afterFinal) => {
      vi.useFakeTimers()
      const workers: ReturnType<typeof stubPreviewWorker>[] = []
      vi.stubGlobal(
        'Worker',
        vi.fn(function () {
          const worker = {
            postMessage: vi.fn(),
            terminate: vi.fn(),
            onerror: null,
            onmessage: null as
              | ((event: MessageEvent<TessellationResponse>) => void)
              | null,
          }
          workers.push(worker)
          return worker
        })
      )
      const transport = new ConnectionManager({
        settingsActor: {} as SettingsActorType,
      })
      const first = new ConnectionManager({
        settingsActor: {} as SettingsActorType,
      })
      const second = new ConnectionManager({
        settingsActor: {} as SettingsActorType,
      })
      const send = vi.fn()
      transport.connection = {
        id: 'test-connection',
        send,
      } as unknown as ConnectionManager['connection']
      const detachFirst = first.useLocalTransport(transport)
      const detachSecond = second.useLocalTransport(transport)
      const a = fixture(undefined, undefined, undefined, undefined, first)
      const b = fixture(undefined, undefined, undefined, undefined, second)
      const project = {
        type: 'exec_kcl_project' as const,
        request_id: 'project',
        project: { files: [], entrypoint: 'main.kcl' },
      }
      const projectResponse = transport
        .sendCommand('project', {
          command: project,
          range: [0, 0, 0],
          idToRangeMap: {},
        })
        .catch(() => undefined)
      a.manager.isExecutingSignal.value = true
      b.manager.isExecutingSignal.value = true
      try {
        await Promise.all([
          a.state.captureExecutionPreview(project),
          b.state.captureExecutionPreview(project),
        ])
        await vi.advanceTimersByTimeAsync(5000)
        const exports = send.mock.calls
          .map(([command]) => command)
          .filter((command) => command.type === 'preview_export')
        expect(exports).toHaveLength(1)
        const requestId = exports[0].request_id
        expect(transport.pendingCommands[requestId].command).toMatchObject({
          type: 'preview_export',
          execution_id: 'project',
        })
        const receive = transport.createMessageHandler()
        let finalA: Group | null = null
        let finalB: Group | null = null
        if (afterFinal) {
          receive(
            new MessageEvent('message', {
              data: JSON.stringify({
                success: true,
                request_id: 'project',
                resp: {
                  type: 'exec_kcl_project',
                  data: { result: { issues: [] } },
                },
              }),
            })
          )
          await vi.advanceTimersByTimeAsync(0)
          expect(transport.pendingCommands.project).toBeUndefined()
          vi.useRealTimers()
          a.done()
          b.done()
          await Promise.all([
            a.renderer.modelLoadSettled,
            b.renderer.modelLoadSettled,
          ])
          finalA = a.state.currentModel
          finalB = b.state.currentModel
          expect(finalA).not.toBeNull()
          expect(finalB).not.toBeNull()
        }
        receive(
          new MessageEvent('message', {
            data: JSON.stringify({
              ...nativeExportResponse()[0],
              request_id: requestId,
            }),
          })
        )
        if (afterFinal) {
          await vi.waitFor(() =>
            expect(transport.pendingCommands[requestId]).toBeUndefined()
          )
          await Promise.resolve()
          expect(workers).toHaveLength(0)
          expect(a.state.executionPreviewModel).toBeNull()
          expect(b.state.executionPreviewModel).toBeNull()
          expect(a.state.currentModel).toBe(finalA)
          expect(b.state.currentModel).toBe(finalB)
        } else {
          await vi.advanceTimersByTimeAsync(0)
          expect(workers).toHaveLength(2)
          for (const worker of workers) {
            expect(worker.postMessage).toHaveBeenCalledOnce()
            expect(
              Array.from(worker.postMessage.mock.calls[0][0].snapshot)
            ).toEqual([123, 125])
            worker.onmessage?.(previewWorkerResult(worker))
          }
          expect(a.state.executionPreviewModel).not.toBeNull()
          expect(b.state.executionPreviewModel).not.toBeNull()
        }
      } finally {
        a.renderer.dispose()
        b.renderer.dispose()
        detachFirst()
        detachSecond()
        transport.rejectAllPendingCommands()
        await projectResponse
      }
    }
  )

  it('renders project previews and stops requesting them when the project reply arrives', async () => {
    vi.useFakeTimers()
    const worker = stubPreviewWorker()
    const f = fixture()
    const { pendingCommands, sendCommand } = f.manager.engineCommandManager
    const response =
      Promise.withResolvers<ReturnType<typeof nativeExportResponse>>()
    pendingCommands.project = {
      command: {
        type: 'exec_kcl_project',
        request_id: 'project',
        project: { files: [], entrypoint: 'main.kcl' },
      },
      range: [0, 0, 0],
      idToRangeMap: {},
      ...Promise.withResolvers<[WebSocketResponse]>(),
      isSceneCommand: false,
    }
    sendCommand.mockReturnValueOnce(response.promise)
    f.manager.isExecutingSignal.value = true
    try {
      await f.state.captureExecutionPreview(pendingCommands.project.command)
      expect(sendCommand).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(5000)
      expect(sendCommand).toHaveBeenCalledOnce()
      expect(sendCommand.mock.calls[0][1].command).toMatchObject({
        type: 'preview_export',
        execution_id: 'project',
      })

      response.resolve(nativeExportResponse())
      await vi.advanceTimersByTimeAsync(0)
      worker.onmessage?.(previewWorkerResult(worker))
      expect(f.state.executionPreviewModel).not.toBeNull()
      await vi.advanceTimersByTimeAsync(1000)
      expect(sendCommand).toHaveBeenCalledTimes(2)

      delete pendingCommands.project
      await vi.advanceTimersByTimeAsync(5000)
      expect(sendCommand).toHaveBeenCalledTimes(2)
    } finally {
      f.renderer.dispose()
    }
  })

  it('recovers worker failures with bounded retries and releases hung work', async () => {
    vi.useFakeTimers()
    const workers: {
      postMessage: ReturnType<typeof vi.fn>
      terminate: ReturnType<typeof vi.fn>
      onmessage: ((event: MessageEvent<TessellationResponse>) => void) | null
      onerror: ((event: { message: string }) => void) | null
    }[] = []
    vi.stubGlobal(
      'Worker',
      vi.fn(function () {
        const worker = {
          postMessage: vi.fn(),
          terminate: vi.fn(),
          onmessage: null,
          onerror: null,
        }
        workers.push(worker)
        return worker
      })
    )
    const f = fixture()
    f.manager.engineCommandManager.sendCommand.mockResolvedValue([
      {
        resp: {
          type: 'export',
          data: {
            files: [{ name: 'output.3dm', contents: [123, 125] }],
          },
        },
      },
    ])
    f.manager.isExecutingSignal.value = true
    expect(workers).toHaveLength(0)
    for (let i = 0; i < 3; i++) {
      f.state.nextExecutionPreviewAt = 0
      await f.state.captureExecutionPreview(previewCheckpoint)
      if (i === 0) await vi.advanceTimersByTimeAsync(30_000)
      else workers[i].onerror?.({ message: 'Worker failed to load' })
      expect(workers[i].terminate).toHaveBeenCalledOnce()
      expect(f.state.nativePreviewBusy).toBe(false)
    }
    expect(f.state.nativePreviewUnavailable).toBe(true)
    f.manager.isExecutingSignal.value = false
    f.manager.isExecutingSignal.value = true
    expect(f.state.nativePreviewUnavailable).toBe(false)
    f.state.nextExecutionPreviewAt = 0
    await f.state.captureExecutionPreview(previewCheckpoint)
    expect(workers).toHaveLength(4)
    f.renderer.dispose()
    expect(workers[3].terminate).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each(['runtime', 'legacy'] as const)(
    'discards a pending %s preview as soon as the next run starts',
    async (host) => {
      const worker = stubPreviewWorker()
      const revision = host === 'runtime' ? signal(0) : undefined
      const f = fixture(undefined, undefined, revision)
      const start = () => {
        if (revision) revision.value++
        f.manager.isExecutingSignal.value = true
      }
      const old = Promise.withResolvers<unknown[]>()
      const current = Promise.withResolvers<unknown[]>()
      const send = f.manager.engineCommandManager.sendCommand
      send.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise)
      start()
      f.state.nextExecutionPreviewAt = 0
      const oldCapture = f.state.captureExecutionPreview(previewCheckpoint)
      f.manager.isExecutingSignal.value = false
      start()
      f.state.nextExecutionPreviewAt = 0
      const newCapture = f.state.captureExecutionPreview(previewCheckpoint)
      old.resolve(nativeExportResponse())
      await oldCapture
      expect(worker.postMessage).not.toHaveBeenCalled()
      await f.state.captureExecutionPreview(previewCheckpoint)
      expect(send).toHaveBeenCalledTimes(2)
      current.resolve(nativeExportResponse())
      await newCapture
      expect(worker.postMessage).toHaveBeenCalledOnce()
      f.renderer.dispose()
    }
  )

  it.each(['constructor', 'postMessage'])(
    'recovers a synchronous worker %s failure without blocking final export',
    async (failure) => {
      const worker = {
        postMessage: vi.fn(() => {
          throw new Error('Cannot post')
        }),
        terminate: vi.fn(),
      }
      vi.stubGlobal(
        'Worker',
        vi.fn(function () {
          if (failure === 'constructor') throw new Error('Cannot start worker')
          return worker
        })
      )
      const f = fixture()
      f.manager.isExecutingSignal.value = true
      f.manager.engineCommandManager.sendCommand.mockResolvedValue(
        nativeExportResponse()
      )
      f.state.nextExecutionPreviewAt = 0
      await expect(
        f.state.captureExecutionPreview(previewCheckpoint)
      ).resolves.toBeUndefined()
      expect(worker.postMessage).toHaveBeenCalledTimes(
        failure === 'postMessage' ? 1 : 0
      )
      expect(f.state.nativePreviewBusy).toBe(false)
      f.done()
      await f.renderer.modelLoadSettled
      expect(f.renderer.isLoadedSceneCurrent()).toBe(true)
      expect(f.manager.rustContext.export).toHaveBeenCalledOnce()
      f.renderer.dispose()
    }
  )

  it('fits orthographic depth to a preview extending past the committed model', async () => {
    const f = fixture()
    f.done()
    await f.renderer.modelLoadSettled
    const camera = new OrthographicCamera()
    f.state.camera = camera
    f.state.executionPreviewModel = new Mesh(new BoxGeometry(1, 1, 10))
    f.state.prepareDepth()
    expect(camera.far - camera.near).toBeGreaterThan(10)
    f.renderer.dispose()
  })

  it('retains the committed model while a preview is displayed, then replaces both with the final scene', async () => {
    const worker = stubPreviewWorker()
    const f = fixture()
    f.done()
    await f.renderer.modelLoadSettled
    const committed = f.state.currentModel
    f.onModelLoadSettled.mockClear()
    f.manager.isExecutingSignal.value = true
    f.state.nextExecutionPreviewAt = 0
    f.manager.engineCommandManager.sendCommand.mockResolvedValue(
      nativeExportResponse()
    )
    await f.state.captureExecutionPreview(previewCheckpoint)
    worker.onmessage?.(previewWorkerResult(worker))
    const preview = f.state.executionPreviewModel
    expect(preview).not.toBeNull()
    expect(f.state.currentModel).toBe(committed)
    expect(committed?.visible).toBe(false)
    f.state.nextExecutionPreviewAt = 0
    await f.state.captureExecutionPreview(previewCheckpoint)
    worker.onmessage?.(previewWorkerResult(worker, 0))
    expect(worker.postMessage).toHaveBeenCalledTimes(2)
    const empty = f.state.executionPreviewModel
    expect(empty).toBeInstanceOf(Mesh)
    expect((empty as Mesh).geometry.getAttribute('position').count).toBe(0)
    expect(empty).not.toBe(preview)
    expect(committed?.visible).toBe(false)
    expect(f.state.nativePreviewBusy).toBe(false)
    expect(f.gpu.mbdRenderer.setVisible).toHaveBeenLastCalledWith(false)
    const camera = new PerspectiveCamera()
    f.state.camera = camera
    f.state.render({ width: 300, height: 150 })
    expect(f.gpu.selectionHighlightRenderer.render).toHaveBeenLastCalledWith(
      camera,
      false
    )
    expect(f.onModelLoadSettled).not.toHaveBeenCalled()
    expect(f.renderer.isLoadedSceneCurrent()).toBe(true)
    f.done()
    expect(f.state.executionPreviewModel).toBe(empty)
    await f.renderer.modelLoadSettled
    expect(f.state.currentModel).not.toBe(committed)
    expect(f.gpu.mbdRenderer.setVisible).toHaveBeenLastCalledWith(true)
    f.state.render({ width: 300, height: 150 })
    expect(f.gpu.selectionHighlightRenderer.render).toHaveBeenLastCalledWith(
      camera,
      true
    )
    expect(f.onModelLoadSettled).toHaveBeenCalledExactlyOnceWith(true)
    f.renderer.dispose()
  })

  it('reuses an idle worker after loading the final model and starting another execution', async () => {
    const worker = stubPreviewWorker()
    const f = fixture()
    f.manager.engineCommandManager.sendCommand.mockResolvedValue(
      nativeExportResponse()
    )
    f.manager.isExecutingSignal.value = true
    f.state.nextExecutionPreviewAt = 0
    await f.state.captureExecutionPreview(previewCheckpoint)
    worker.onmessage?.(previewWorkerResult(worker))

    f.done()
    await f.renderer.modelLoadSettled
    expect(worker.terminate).not.toHaveBeenCalled()

    f.manager.isExecutingSignal.value = true
    f.state.nextExecutionPreviewAt = 0
    await f.state.captureExecutionPreview(previewCheckpoint)
    expect(Worker).toHaveBeenCalledOnce()
    expect(worker.postMessage).toHaveBeenCalledTimes(2)

    f.renderer.dispose()
    expect(worker.terminate).toHaveBeenCalledOnce()
  })

  it('keeps the scene empty if execution fails after removing the last body', async () => {
    const worker = stubPreviewWorker()
    const f = fixture()
    f.done()
    await f.renderer.modelLoadSettled
    f.manager.isExecutingSignal.value = true
    f.manager.engineCommandManager.sendCommand.mockResolvedValue(
      nativeExportResponse()
    )
    for (const faces of [1, 0]) {
      f.state.nextExecutionPreviewAt = 0
      await f.state.captureExecutionPreview(previewCheckpoint)
      worker.onmessage?.(previewWorkerResult(worker, faces))
    }
    f.done(false)
    expect(f.state.currentModel?.visible).toBe(false)
    const preview = f.state.executionPreviewModel
    expect(preview).toBeInstanceOf(Mesh)
    expect((preview as Mesh).geometry.getAttribute('position').count).toBe(0)
    f.renderer.dispose()
  })

  it('keeps the loaded model when an execution leaves the scene unchanged', async () => {
    const f = fixture()
    f.done()
    await f.renderer.modelLoadSettled
    const model = f.state.currentModel
    f.onModelLoadSettled.mockClear()

    f.manager.isExecutingSignal.value = true
    f.done(true, false)

    expect(f.manager.rustContext.export).toHaveBeenCalledOnce()
    expect(f.state.currentModel).toBe(model)
    expect(f.onModelLoadSettled).toHaveBeenCalledExactlyOnceWith(undefined)
    f.renderer.dispose()
  })

  it('discards an export if a newer execution starts before it arrives', async () => {
    const f = fixture()
    const pending = Promise.withResolvers<ModelingAppFile[]>()
    f.manager.rustContext.export.mockReturnValueOnce(pending.promise)
    const parse = vi.spyOn(GLTFLoader.prototype, 'parseAsync')
    f.done()
    expect(f.renderer.isLoadedSceneCurrent()).toBe(false)
    f.manager.isExecutingSignal.value = true
    pending.resolve([triangleGlb()])
    await pending.promise
    expect(parse).not.toHaveBeenCalled()
    expect(f.state.currentModel).toBeNull()
    expect(f.onModelLoadSettled).not.toHaveBeenCalled()
    f.done()
    await f.renderer.modelLoadSettled
    expect(f.renderer.isLoadedSceneCurrent()).toBe(true)
    f.renderer.dispose()
  })

  it.each(['missing GLB', 'export rejection', 'parse rejection'])(
    'clears the old model on %s, preserving default planes',
    async (failure) => {
      const f = planeFixture()
      const referencePlane = f.gpu.planeRenderer.planes.get('plane-xy')?.group
      if (!referencePlane) throw new Error('Missing reference plane')
      f.gpu.scene.add(referencePlane)
      f.done()
      await f.renderer.modelLoadSettled
      const mesh = f.state.currentModel?.children[0]
      if (!(mesh instanceof Mesh)) throw new Error('Missing mesh')
      const disposeGeometry = vi.spyOn(mesh.geometry, 'dispose')
      const disposeMaterial = vi.spyOn(mesh.material, 'dispose')
      const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
      if (failure === 'missing GLB') {
        f.manager.rustContext.export.mockResolvedValueOnce(undefined)
      } else if (failure === 'export rejection') {
        f.manager.rustContext.export.mockRejectedValueOnce(
          new Error('Export failed')
        )
      } else {
        vi.spyOn(GLTFLoader.prototype, 'parseAsync').mockRejectedValueOnce(
          new Error('Invalid GLB')
        )
      }
      f.manager.isExecutingSignal.value = true
      f.done()
      await f.renderer.modelLoadSettled
      expect(errorLog).toHaveBeenCalledOnce()

      expect(f.state.currentModel).toBeNull()
      expect(disposeGeometry).toHaveBeenCalledOnce()
      expect(disposeMaterial).toHaveBeenCalledOnce()
      expect(f.gpu.scene.children).toEqual([referencePlane])
      // The edge and sketch-line data are empty: the fake edge renderers have no lines.
      expect(f.picker.setTargets).toHaveBeenLastCalledWith(
        f.defaultTargets,
        null,
        { source: f.gpu.edgeRenderer.lines, targets: [] },
        { source: f.gpu.sketchLineRenderer.lines, targets: [] },
        // No model, so no batched faces.
        undefined
      )
      expect(f.highlights.setTargets).toHaveBeenLastCalledWith(f.defaultTargets)
      expect(f.state.baseRenderDirty).toBe(true)
      // Once for the first model, once for the failure.
      expect(f.onModelLoadSettled).toHaveBeenCalledTimes(2)
      expect(f.onModelLoadSettled).toHaveBeenLastCalledWith(undefined)
      expect(f.manager.rustContext.export).toHaveBeenCalledTimes(2)
      f.renderer.dispose()
    }
  )

  it('blocks picking on a failed run and clears the preview and offset planes on file switch', async () => {
    const f = planeFixture()
    f.manager.isExecutingSignal.value = true
    const preview = new Mesh(new BoxGeometry())
    f.state.executionPreviewModel = preview
    f.gpu.scene.add(preview)
    f.done(false)
    expect(f.state.executionPreviewModel).toBe(preview)
    expect(f.state.nativePreviewNotice?.textContent).toBe(
      'Preview only · model update failed'
    )
    f.renderer.setPickingEnabled(true)
    expect(await f.pick(true)).toEqual({})
    expect(f.picker.pick).not.toHaveBeenCalled()
    expect(f.manager.rustContext.export).not.toHaveBeenCalled()
    expect(f.gpu.planeRenderer.planes.has('offset')).toBe(true)
    f.manager.path = '/another-file.kcl'
    f.manager.dispatchEvent(new CustomEvent('file-changed'))
    expect(f.state.executionPreviewModel).toBeNull()
    expect(f.state.nativePreviewNotice).toBeNull()
    f.manager.diagnosticsSignal.value = [{ severity: 'error' }]
    expect(f.gpu.planeRenderer.planes.has('offset')).toBe(false)
    expect(f.gpu.planeRenderer.planes.has('plane-xy')).toBe(true)
    expect(f.state.nativePreviewNotice?.textContent).toBe(
      'Model couldn’t be updated'
    )
    f.renderer.dispose()
  })

  it('does not install an in-flight final model after a same-file parse error', async () => {
    const f = planeFixture()
    const exported = Promise.withResolvers<ModelingAppFile[]>()
    f.manager.rustContext.export.mockReturnValue(exported.promise)
    const refresh = (
      f.renderer as unknown as { refreshModel(): Promise<void> }
    ).refreshModel()
    f.manager.diagnosticsSignal.value = [{ severity: 'error' }]
    exported.resolve([triangleGlb()])
    await refresh
    expect(f.state.currentModel).toBeNull()
    expect(await f.pick(true)).toEqual({})
    expect(f.picker.pick).not.toHaveBeenCalled()
    expect(f.state.nativePreviewNotice?.textContent).toContain(
      'Model couldn’t be updated'
    )
    f.renderer.dispose()
  })

  it('retains the same-file model on a parse error, but not when identical text belongs to another file', async () => {
    const f = fixture()
    f.done()
    await f.renderer.modelLoadSettled
    const previous = f.state.currentModel
    f.manager.diagnosticsSignal.value = [{ severity: 'error' }]
    expect(f.state.currentModel).toBe(previous)
    expect(f.state.nativePreviewNotice?.textContent).toBe(
      'Model couldn’t be updated'
    )
    f.manager.path = '/new-file.kcl'
    f.manager.dispatchEvent(new CustomEvent('file-changed'))
    expect(f.state.currentModel).toBeNull()
    f.renderer.dispose()
  })

  it('restores picking after undoing a parse error to a cached model', async () => {
    const f = planeFixture()
    f.done()
    await f.renderer.modelLoadSettled
    const previous = f.state.currentModel
    const { integerIdPicker: picker, selectionHighlightRenderer: highlights } =
      f.gpu
    picker.setTargets.mockClear()
    picker.clearModel.mockClear()
    highlights.setTargets.mockClear()
    highlights.clearModel.mockClear()

    f.manager.diagnosticsSignal.value = [{ severity: 'error' }]
    expect(picker.clearModel).toHaveBeenCalled()
    expect(highlights.clearModel).toHaveBeenCalled()
    f.manager.isExecutingSignal.value = true
    f.manager.diagnosticsSignal.value = []
    f.done(true, false)

    expect(f.state.currentModel).toBe(previous)
    expect(f.manager.rustContext.export).toHaveBeenCalledOnce()
    expect(await f.pick(true)).not.toEqual({})
    expect(picker.pick).toHaveBeenCalledOnce()
    expect(picker.setTargets).toHaveBeenCalledOnce()
    expect(highlights.setTargets).toHaveBeenCalledOnce()
    f.renderer.dispose()
  })

  it('loads the next revision after a failed run without a busy signal', async () => {
    const revision = signal(0)
    const f = planeFixture('plane-xy', fixture(undefined, undefined, revision))
    const complete = (successful: boolean) => {
      revision.value++
      f.manager.engineSceneGenerationSignal.value += 1
      f.manager.dispatchEvent(
        new CustomEvent('execution-done', {
          detail: {
            successful,
            isInterrupted: false,
            hasErrors: !successful,
          },
        })
      )
    }

    try {
      complete(false)
      expect(await f.pick(true)).toEqual({})
      expect(f.picker.pick).not.toHaveBeenCalled()
      complete(true)
      await f.renderer.modelLoadSettled
      expect(f.state.currentModel).not.toBeNull()
      expect(f.renderer.isLoadedSceneCurrent()).toBe(true)
      expect(await f.pick(true)).not.toEqual({})
      expect(f.picker.pick).toHaveBeenCalledOnce()
      expect(f.state.nativePreviewNotice).toBeNull()
      expect(f.onModelLoadSettled).toHaveBeenLastCalledWith(true)
    } finally {
      f.renderer.dispose()
    }
  })

  it('does not preview the previous file when the new run fails before reaching the engine', async () => {
    const f = fixture()
    f.done()
    await f.renderer.modelLoadSettled
    f.manager.engineCommandManager.sendCommand.mockClear()
    f.manager.path = '/other.kcl'
    f.manager.dispatchEvent(new CustomEvent('file-changed'))
    f.manager.isExecutingSignal.value = true
    f.done(false, false)
    expect(f.manager.engineCommandManager.sendCommand).not.toHaveBeenCalled()
    f.renderer.dispose()
  })

  it('keeps the previous model when a syntax failure retains the engine generation', async () => {
    const f = fixture()
    try {
      f.manager.execState.engineSceneGeneration = 1
      f.done()
      await f.renderer.modelLoadSettled
      const model = f.state.currentModel
      expect(model).not.toBeNull()
      f.manager.isExecutingSignal.value = true
      f.done(false, false)
      expect(f.manager.engineCommandManager.sendCommand).not.toHaveBeenCalled()
      expect(f.state.currentModel).toBe(model)
      expect(f.state.nativePreviewNotice?.textContent).toBe(
        'Model couldn’t be updated'
      )
    } finally {
      f.renderer.dispose()
    }
  })

  it('refreshes offset planes when a failed run changes the engine generation', async () => {
    const f = fixture()
    const { planeRenderer } = f.gpu
    const oldPlane = offsetPlane()
    const newPlane = { ...oldPlane, id: 'new-offset' }
    try {
      f.manager.artifactGraph.set(oldPlane.id, oldPlane)
      f.manager.execState.engineSceneGeneration = 1
      f.done()
      await f.renderer.modelLoadSettled
      expect(planeRenderer.planes.has(oldPlane.id)).toBe(true)

      f.manager.isExecutingSignal.value = true
      f.manager.artifactGraph.delete(oldPlane.id)
      f.manager.artifactGraph.set(newPlane.id, newPlane)
      f.manager.execState.engineSceneGeneration = 2
      f.done(false)
      expect(planeRenderer.planes.has(oldPlane.id)).toBe(false)
      expect(planeRenderer.planes.has(newPlane.id)).toBe(true)
    } finally {
      f.renderer.dispose()
    }
  })

  it('keeps the loaded scene current when the open file is renamed in place', async () => {
    const f = fixture()
    try {
      f.done()
      await f.renderer.modelLoadSettled
      const model = f.state.currentModel
      f.manager.path = '/renamed.kcl'
      f.manager.dispatchEvent(new Event('file-renamed'))
      expect(f.renderer.isLoadedSceneCurrent()).toBe(true)
      expect(f.state.currentModel).toBe(model)
      f.manager.isExecutingSignal.value = true
      f.done()
      await f.renderer.modelLoadSettled
      expect(f.renderer.isLoadedSceneCurrent()).toBe(true)
    } finally {
      f.renderer.dispose()
    }
  })

  it.each(['visible', 'worker', 'export'])(
    'refreshes surviving solids when an earlier preview is %s at failure',
    async (phase) => {
      const worker = stubPreviewWorker()
      const f = fixture()
      try {
        const send = f.manager.engineCommandManager.sendCommand
        const first =
          Promise.withResolvers<ReturnType<typeof nativeExportResponse>>()
        send.mockResolvedValue(nativeExportResponse())
        if (phase === 'export') send.mockReturnValueOnce(first.promise)
        f.manager.isExecutingSignal.value = true
        f.state.nextExecutionPreviewAt = 0
        const early = f.state.captureExecutionPreview(previewCheckpoint)
        expect(send).toHaveBeenCalledOnce()
        if (phase !== 'export') await early
        if (phase === 'visible') {
          worker.onmessage?.(previewWorkerResult(worker))
          expect(f.state.executionPreviewModel).not.toBeNull()
        }
        f.state.nextExecutionPreviewAt = performance.now() + 2000
        await f.state.captureExecutionPreview(previewCheckpoint)
        expect(send).toHaveBeenCalledOnce()
        f.manager.execState.engineSceneGeneration = 1
        f.done(false)
        if (phase === 'export') {
          first.resolve(nativeExportResponse())
          await early
        }
        if (phase !== 'visible') worker.onmessage?.(previewWorkerResult(worker))
        const partial = f.state.executionPreviewModel
        await vi.waitFor(() =>
          expect(worker.postMessage).toHaveBeenCalledTimes(2)
        )
        expect(send).toHaveBeenCalledTimes(2)
        worker.onmessage?.(previewWorkerResult(worker))
        expect(f.state.executionPreviewModel).not.toBeNull()
        expect(f.state.executionPreviewModel).not.toBe(partial)
        expect(send).toHaveBeenCalledTimes(2)
        expect(f.manager.rustContext.export).not.toHaveBeenCalled()
        expect(f.state.nativePreviewNotice?.textContent).toBe(
          'Preview only · model update failed'
        )
      } finally {
        f.renderer.dispose()
      }
    }
  )

  it('captures surviving geometry for an early failure without requesting final GLTF', async () => {
    const worker = stubPreviewWorker()
    const f = fixture()
    f.manager.engineCommandManager.sendCommand.mockResolvedValue(
      nativeExportResponse()
    )
    f.manager.execState.engineSceneGeneration = 1
    f.done(false)
    await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalledOnce())
    const onmessage = worker.onmessage
    if (!onmessage) throw new Error('Missing worker callback')
    const result = previewWorkerResult(worker)
    onmessage(result)
    expect(f.state.executionPreviewModel).not.toBeNull()
    expect(f.state.nativePreviewNotice?.textContent).toBe(
      'Preview only · model update failed'
    )
    expect(f.manager.rustContext.export).not.toHaveBeenCalled()
    f.manager.path = '/other.kcl'
    f.manager.dispatchEvent(new CustomEvent('file-changed'))
    onmessage(result)
    expect(f.state.executionPreviewModel).toBeNull()
    f.renderer.dispose()
  })

  it('does not export failed executions and settles failed exports without retrying', async () => {
    const f = fixture()
    f.done(false)
    expect(f.manager.rustContext.export).not.toHaveBeenCalled()
    expect(f.onModelLoadSettled).toHaveBeenCalledOnce()
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
    f.manager.rustContext.export.mockResolvedValueOnce(undefined)
    f.manager.isExecutingSignal.value = true
    f.done()
    await f.renderer.modelLoadSettled
    expect(errorLog).toHaveBeenCalledOnce()
    expect(f.manager.rustContext.export).toHaveBeenCalledOnce()
    expect(f.onModelLoadSettled).toHaveBeenCalledTimes(2)
    f.renderer.dispose()
  })

  it('frees the ambient occlusion pipeline when SSAO is turned off', () => {
    const f = fixture()
    f.renderer.setEnableSSAO(true)
    const dispose = vi.fn()
    f.state.ambientOcclusionPipeline = {
      pipeline: { dispose },
      scenePass: { dispose },
      aoPass: { dispose },
      denoisePass: null,
      denoiseNoiseTexture: null,
    }
    f.renderer.setEnableSSAO(false)
    expect(dispose).toHaveBeenCalledTimes(3)
    expect(f.state.ambientOcclusionPipeline).toBeNull()
    f.renderer.dispose()
  })

  it('draws sketch lines in dark-theme colours on the black Retro CAD and Phosphor background', () => {
    const f = fixture()
    const setPlaneTheme = vi.spyOn(f.gpu.planeRenderer, 'setTheme')
    for (const style of ['retrocad', 'phosphor'] as const) {
      f.renderer.setViewportRendering(style)
      expect(f.gpu.sketchLineRenderer.setColor).toHaveBeenLastCalledWith(
        getSketchLineColor(Themes.Dark)
      )
      expect(setPlaneTheme).toHaveBeenLastCalledWith(Themes.Dark)
      f.renderer.setTheme(Themes.Dark)
      f.renderer.setTheme(Themes.Light)
      expect(f.gpu.sketchLineRenderer.setColor).toHaveBeenLastCalledWith(
        getSketchLineColor(Themes.Dark)
      )
      f.renderer.setViewportRendering('default')
      expect(f.gpu.sketchLineRenderer.setColor).toHaveBeenLastCalledWith(
        getSketchLineColor(Themes.Light)
      )
      expect(setPlaneTheme).toHaveBeenLastCalledWith(Themes.Light)
    }
    f.renderer.dispose()
  })
})

// Runs the real initialize() up to renderer.init(), which these tests control.
describe('local renderer GPU failures', () => {
  beforeEach(() => {
    const prototype = LocalRenderer.prototype as unknown as RendererInternals
    vi.spyOn(prototype, 'scheduleRender').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(reportClientError).mockClear()
  })
  afterEach(() => vi.restoreAllMocks())

  it('reports a renderer that cannot start', async () => {
    const error = new Error('Error creating WebGL context.')
    vi.spyOn(WebGPURenderer.prototype, 'init').mockRejectedValue(error)
    const f = fixture()
    await vi.waitFor(() =>
      expect(f.onRendererFailed).toHaveBeenCalledWith({
        kind: 'initialization',
        message: 'Error creating WebGL context.',
      })
    )
    expect(reportClientError).toHaveBeenCalledExactlyOnceWith({
      code: 'local_renderer_failure',
      message: 'Local renderer failed: initialization',
      error,
      dedupeKey: 'LocalRenderer:initialization',
      extra: { kind: 'initialization' },
    })
    // Tests mustn't wait for a model it will never load.
    expect(f.renderer.isModelSettled).toBe(true)
    f.renderer.dispose()
  })

  it('reports a GPU lost while rendering, but not after dispose', async () => {
    const init = vi
      .spyOn(WebGPURenderer.prototype, 'init')
      .mockReturnValue(new Promise(() => {}))
    const f = fixture()
    await vi.waitFor(() => expect(init).toHaveBeenCalledOnce())
    const created = init.mock.contexts[0] as WebGPURenderer
    const lost = {
      api: 'WebGL' as const,
      message: 'Context lost',
      reason: 'unknown',
      originalEvent: null,
    }
    const dispose = vi.spyOn(f.renderer, 'dispose')
    created.onDeviceLost(lost)
    expect(f.onRendererFailed).toHaveBeenCalledExactlyOnceWith({
      kind: 'lost',
      message: 'Context lost',
    })
    expect(reportClientError).toHaveBeenCalledExactlyOnceWith({
      code: 'local_renderer_failure',
      message: 'Local renderer failed: lost',
      dedupeKey: 'LocalRenderer:lost',
      extra: {
        kind: 'lost',
        api: 'WebGL',
        reason: 'unknown',
        message: 'Context lost',
      },
    })
    // three.js's own handler still runs, so it skips work on the lost device.
    expect(Reflect.get(created, '_isDeviceLost')).toBe(true)
    // A lost renderer stops, so it can't capture a blank thumbnail.
    expect(dispose).toHaveBeenCalledOnce()
    expect(f.renderer.readFrame(() => 'frame')).toBeUndefined()
    f.renderer.dispose()
    created.onDeviceLost(lost)
    expect(f.onRendererFailed).toHaveBeenCalledOnce()
    expect(reportClientError).toHaveBeenCalledOnce()
  })
})

// A minimal standard GLB: no Zoo extensions/extras or external resources.
function offsetPlane(): Extract<Artifact, { type: 'plane' }> {
  return {
    type: 'plane',
    id: 'offset',
    pathIds: [],
    codeRef: { range: [0, 1, 0], pathToNode: [], nodePath: { steps: [] } },
    planeInfo: {
      origin: { x: 0, y: 0, z: 20, units: 'mm' },
      xAxis: { x: 1, y: 0, z: 0, units: null },
      yAxis: { x: 0, y: 1, z: 0, units: null },
      zAxis: { x: 0, y: 0, z: 1, units: null },
    },
    size: 100,
  }
}

function triangleGlb(withBody = false): ModelingAppFile {
  const vertices = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])
  const json = JSON.stringify({
    asset: { version: '2.0' },
    extensionsUsed: ['KITTYCAD_boundary_representation'],
    extensions: {
      KITTYCAD_boundary_representation: {
        curves3D: [],
        solids: withBody
          ? [{ mesh: 0, shells: [], extras: { KITTYCAD: { uuid: 'body' } } }]
          : undefined,
        faces: withBody
          ? [{ surface: [0, 1], extras: { KITTYCAD: { uuid: 'face' } } }]
          : undefined,
      },
    },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [
      {
        primitives: [
          {
            attributes: { POSITION: 0 },
            material: 0,
            extras: withBody ? { KITTYCAD: { faceIndex: 0 } } : undefined,
          },
        ],
      },
    ],
    materials: [
      { pbrMetallicRoughness: { metallicFactor: 0.3, roughnessFactor: 0.4 } },
    ],
    buffers: [{ byteLength: vertices.byteLength }],
    bufferViews: [{ buffer: 0, byteLength: vertices.byteLength }],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: 3,
        type: 'VEC3',
        min: [0, 0, 0],
        max: [1, 1, 0],
      },
    ],
  })
  const jsonBytes = new TextEncoder().encode(
    json.padEnd(Math.ceil(json.length / 4) * 4, ' ')
  )
  const bytes = new Uint8Array(
    12 + 8 + jsonBytes.length + 8 + vertices.byteLength
  )
  const header = new DataView(bytes.buffer)
  header.setUint32(0, 0x46546c67, true)
  header.setUint32(4, 2, true)
  header.setUint32(8, bytes.length, true)
  header.setUint32(12, jsonBytes.length, true)
  header.setUint32(16, 0x4e4f534a, true)
  bytes.set(jsonBytes, 20)
  const binOffset = 20 + jsonBytes.length
  header.setUint32(binOffset, vertices.byteLength, true)
  header.setUint32(binOffset + 4, 0x004e4942, true)
  bytes.set(new Uint8Array(vertices.buffer), binOffset + 8)
  return { name: 'model.glb', contents: bytes }
}
