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
import type { EngineCommand } from '@src/lang/std/artifactGraph'
import { signal } from '@preact/signals-core'
import type { KclManager } from '@src/lang/KclManager'
import { legacyLocalRendererHost } from '@src/clientSideScene/localRenderer/legacyHost'
import type { LocalSelectionCommandHandler } from '@src/clientSideScene/localSelectionCommandProxy'
import type ModelingAppFile from '@src/lib/modelingAppFile'
import { Signal } from '@src/lib/signal'
import { defaultSelectionFilter } from '@src/lib/selectionFilterUtils'
import { Themes } from '@src/lib/theme'
import { reportRejection } from '@src/lib/trap'
import {
  Box3,
  BufferGeometry,
  Float32BufferAttribute,
  Group,
  Mesh,
  OrthographicCamera,
  PerspectiveCamera,
  Scene,
  Vector3,
} from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshStandardNodeMaterial, WebGPURenderer } from 'three/webgpu'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@src/lang/KclManager', () => ({
  KclManagerEvents: { ExecutionDone: 'execution-done' },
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
  LocalRenderer,
  assignFaceUuids,
} from '@src/clientSideScene/localRenderer/LocalRenderer'
import { getSketchLineColor } from '@src/clientSideScene/localRenderer/EdgeRenderer'
import { PlaneRenderer } from '@src/clientSideScene/localRenderer/PlaneRenderer'
import { reportClientError } from '@src/lib/clientErrors'
import { resetCameraPosition } from '@src/lib/resetCameraPosition'
import type { Artifact } from '@src/lang/wasm'

// Exercise the real export/GLTFLoader lifecycle without requesting a GPU device.
type RendererInternals = {
  initialize(): Promise<void>
  scheduleRender(): void
  gpu: FakeGpu | null
  currentModel: Group | null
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
      setEdgesVisible: vi.fn(),
      clearModel: vi.fn(),
      dispose: vi.fn(),
    },
    selectionHighlightRenderer: {
      setTargets: vi.fn(),
      setHover: vi.fn(),
      setSelection: vi.fn(),
      setBackgroundColor: vi.fn(),
      clearModel: vi.fn(),
      dispose: vi.fn(),
    },
    mbdRenderer: {
      setGeometry: vi.fn(),
      update: vi.fn(() => Promise.resolve()),
      updateView: vi.fn(),
      setTheme: vi.fn(),
      getBounds: vi.fn(() => new Box3()),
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
  selectedIds?: string[],
  claimInitialCameraFrame?: () => boolean
) {
  const manager = Object.assign(new EventTarget(), {
    artifactGraph: new Map([
      ['triangle', { type: 'sweep', surfaceIds: ['face', 'missing'] }],
    ]),
    engineSceneGenerationSignal: signal(0),
    execState: { engineSceneGeneration: null },
    isExecutingSignal: signal(false),
    selectionFilter: signal<EntityType[]>([...defaultSelectionFilter]),
    get isExecuting() {
      return this.isExecutingSignal.value
    },
    systemDeps: { settings: {} },
    engineCommandManager: {
      sendSceneCommand: vi.fn().mockResolvedValue(
        selectedIds
          ? {
              resp: {
                type: 'modeling',
                data: {
                  modeling_response: {
                    type: 'select_get',
                    data: { entity_ids: selectedIds },
                  },
                },
              },
            }
          : undefined
      ),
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
      },
    },
  })
  manager.sceneInfra.camControls.camera.position.set(100, -100, 100)
  const onModelLoadSettled = vi.fn()
  const onRendererFailed = vi.fn()
  const renderer = new LocalRenderer(
    document.createElement('div'),
    {
      ...legacyLocalRendererHost(manager as unknown as KclManager),
      claimInitialCameraFrame,
    },
    {
      theme: Themes.Light,
      enableSSAO: false,
      viewportRendering: 'default',
      shouldHighlightEdges: false,
      fixedSizeGrid: true,
      backfaceColor: '#00D5FF',
      onModelLoadSettled,
      onRendererFailed,
    }
  )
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
    renderer,
    state,
    gpu,
    manager,
    done,
    onModelLoadSettled,
    onRendererFailed,
  }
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
  afterEach(() => vi.restoreAllMocks())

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

  function planeFixture(id = 'plane-xy') {
    const f = fixture()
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

  it('projects an existing selection when its local renderer is remounted', async () => {
    const f = fixture(new PerspectiveCamera(), ['plane-xy'])
    try {
      f.gpu.planeRenderer.updateDefaultPlanes(
        f.manager.rustContext.defaultPlanes
      )
      f.renderer.setDefaultPlaneVisibility({ xy: true, yz: false, xz: false })
      const targets = f.gpu.planeRenderer.planes.get('plane-xy')?.meshes
      expect(targets?.length).toBeGreaterThan(0)
      await vi.waitFor(() =>
        expect(
          f.gpu.selectionHighlightRenderer.setSelection
        ).toHaveBeenLastCalledWith(targets)
      )
    } finally {
      f.renderer.dispose()
    }
  })

  it.each<EntityType>(['solid3d', 'object'])(
    'restores a retained body highlight with the %s filter without picking again',
    async (filter) => {
      const f = fixture(new PerspectiveCamera(), ['body-b'])
      f.manager.selectionFilter.value = [filter]
      f.manager.engineCommandManager.sendSceneCommand.mockImplementation(
        async (
          request: EngineCommand
        ): Promise<WebSocketResponse | undefined> => {
          if (request.type !== 'modeling_cmd_req') return undefined
          const command = request.cmd
          if (command.type === 'select_get')
            return {
              success: true,
              request_id: request.cmd_id,
              resp: {
                type: 'modeling',
                data: {
                  modeling_response: {
                    type: 'select_get',
                    data: { entity_ids: ['body-b'] },
                  },
                },
              },
            }
          if (command.type === 'query_entity_type')
            return {
              success: true,
              request_id: request.cmd_id,
              resp: {
                type: 'modeling',
                data: {
                  modeling_response: {
                    type: 'query_entity_type',
                    data: {
                      reference: {
                        type: 'face',
                        face_id: command.entity_id,
                        topology_fallback: {
                          parent_id:
                            command.entity_id === 'face-a'
                              ? 'body-a'
                              : 'body-b',
                          primitive_index: 0,
                        },
                      },
                    },
                  },
                },
              },
            }
          return undefined
        }
      )
      f.manager.rustContext.export.mockResolvedValue([
        triangleGlb([['face-a'], ['face-b1', 'face-b2']]),
      ])
      try {
        f.done()
        await vi.waitFor(() => {
          const selectedFaces: Mesh[] = []
          f.state.currentModel?.traverse((object) => {
            if (object instanceof Mesh && object.userData.bodyMeshIndex === 1)
              selectedFaces.push(object)
          })
          expect(selectedFaces).toHaveLength(2)
          expect(
            f.gpu.selectionHighlightRenderer.setSelection
          ).toHaveBeenLastCalledWith(selectedFaces)
        })
        expect(f.gpu.integerIdPicker.pick).not.toHaveBeenCalled()
      } finally {
        f.renderer.dispose()
      }
    }
  )

  it('does not apply a delayed body lookup to a replacement model', async () => {
    const f = fixture(new PerspectiveCamera(), ['body'])
    const pending = Promise.withResolvers<WebSocketResponse>()
    const queried = Promise.withResolvers<undefined>()
    const response = (face: string): WebSocketResponse => ({
      success: true,
      request_id: 'body-query',
      resp: {
        type: 'modeling',
        data: {
          modeling_response: {
            type: 'query_entity_type',
            data: {
              reference: {
                type: 'face',
                face_id: face,
                topology_fallback: { parent_id: 'body', primitive_index: 0 },
              },
            },
          },
        },
      },
    })
    f.manager.engineCommandManager.sendSceneCommand.mockImplementation(
      async (
        request: EngineCommand
      ): Promise<WebSocketResponse | undefined> => {
        if (request.type !== 'modeling_cmd_req') return undefined
        if (request.cmd.type === 'select_get')
          return {
            success: true,
            request_id: request.cmd_id,
            resp: {
              type: 'modeling',
              data: {
                modeling_response: {
                  type: 'select_get',
                  data: { entity_ids: ['body'] },
                },
              },
            },
          }
        if (request.cmd.type === 'query_entity_type') {
          if (request.cmd.entity_id === 'old-face') {
            queried.resolve(undefined)
            return pending.promise
          }
          return response('new-face')
        }
        return undefined
      }
    )
    const install = (id: string) => {
      const model = new Group()
      const face = new Mesh()
      face.userData = { faceUuid: id, bodyMeshIndex: 0 }
      model.add(face)
      f.state.currentModel = model
      f.state.loadedSceneGeneration =
        f.manager.engineSceneGenerationSignal.value
      f.state.rebuildSelectionTargets()
      return face
    }
    try {
      const old = install('old-face')
      await queried.promise
      const current = install('new-face')
      await vi.waitFor(() =>
        expect(
          f.gpu.selectionHighlightRenderer.setSelection
        ).toHaveBeenLastCalledWith([current])
      )
      pending.resolve(response('old-face'))
      await pending.promise
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(
        f.gpu.selectionHighlightRenderer.setSelection
      ).toHaveBeenLastCalledWith([current])
      expect(
        f.gpu.selectionHighlightRenderer.setSelection.mock.calls.some(
          ([targets]) => targets.includes(old)
        )
      ).toBe(false)
    } finally {
      pending.resolve(response('old-face'))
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
      await Promise.resolve()
      f.manager.engineCommandManager.sendSceneCommand.mockClear()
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

  it('merges the faces after the depth bias, without ever drawing them one by one', async () => {
    const f = fixture()
    f.done()
    await vi.waitFor(() => expect(f.onModelLoadSettled).toHaveBeenCalled())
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
    await vi.waitFor(() => expect(f.renderer.isModelSettled).toBe(true))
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
    await vi.waitFor(() => expect(f.state.drawnFaces).not.toBeNull())
    expect(f.gpu.scene.children).not.toContain(f.state.currentModel)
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
      await vi.waitFor(() => expect(f.state.currentModel).not.toBeNull())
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

  it('reports the new model only after camera framing finishes', async () => {
    const f = fixture()
    const framing = Promise.withResolvers<undefined>()
    vi.mocked(resetCameraPosition).mockReturnValueOnce(framing.promise)
    try {
      f.done()
      await vi.waitFor(() => expect(resetCameraPosition).toHaveBeenCalledOnce())
      expect(f.onModelLoadSettled).not.toHaveBeenCalled()
      framing.resolve(undefined)
      await vi.waitFor(() =>
        expect(f.onModelLoadSettled).toHaveBeenCalledExactlyOnceWith(true)
      )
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
    const first = fixture(camera, undefined, claimInitialCameraFrame)
    first.done()
    await vi.waitFor(() =>
      expect(first.renderer.isLoadedSceneCurrent()).toBe(true)
    )
    expect(resetCameraPosition).toHaveBeenCalledOnce()
    first.renderer.dispose()

    const reattached = fixture(camera, undefined, claimInitialCameraFrame)
    camera.position.set(10, 20, 30)
    reattached.done()
    await vi.waitFor(() =>
      expect(reattached.renderer.isLoadedSceneCurrent()).toBe(true)
    )
    expect(resetCameraPosition).toHaveBeenCalledOnce()
    expect(camera.position.toArray()).toEqual([10, 20, 30])
    reattached.renderer.resetCameraAfterModelLoad()
    expect(resetCameraPosition).toHaveBeenCalledTimes(2)
    reattached.renderer.dispose()
  })

  it('retains reset requests across failed loads and consumes initial framing only once', async () => {
    const claimInitialCameraFrame = vi.fn(() => false)
    const f = fixture(
      new PerspectiveCamera(45, 1, 0.1, 10000),
      undefined,
      claimInitialCameraFrame
    )
    try {
      f.renderer.resetCameraAfterModelLoad()
      f.done(false)
      expect(resetCameraPosition).not.toHaveBeenCalled()
      expect(claimInitialCameraFrame).not.toHaveBeenCalled()
      f.done()
      await vi.waitFor(() =>
        expect(f.renderer.isLoadedSceneCurrent()).toBe(true)
      )
      expect(resetCameraPosition).toHaveBeenCalledOnce()
      expect(claimInitialCameraFrame).toHaveBeenCalledOnce()

      f.done(false)
      f.renderer.resetCameraAfterModelLoad()
      expect(resetCameraPosition).toHaveBeenCalledOnce()
      f.done()
      await vi.waitFor(() =>
        expect(f.renderer.isLoadedSceneCurrent()).toBe(true)
      )
      expect(resetCameraPosition).toHaveBeenCalledTimes(2)
      expect(claimInitialCameraFrame).toHaveBeenCalledOnce()

      f.done()
      await vi.waitFor(() =>
        expect(f.renderer.isLoadedSceneCurrent()).toBe(true)
      )
      expect(resetCameraPosition).toHaveBeenCalledTimes(2)
    } finally {
      f.renderer.dispose()
    }
  })

  it('keeps planes in fit bounds until their visibility update follows the model load', async () => {
    const f = fixture()
    f.gpu.planeRenderer.updateDefaultPlanes(f.manager.rustContext.defaultPlanes)
    f.done()
    await vi.waitFor(() => expect(f.renderer.isLoadedSceneCurrent()).toBe(true))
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

  it('keeps the loaded model when an execution leaves the scene unchanged', async () => {
    const f = fixture()
    f.done()
    await vi.waitFor(() => expect(f.state.currentModel).not.toBeNull())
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
    await vi.waitFor(() => expect(f.state.currentModel).not.toBeNull())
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
      await vi.waitFor(() => expect(f.state.currentModel).not.toBeNull())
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
      await vi.waitFor(() => expect(errorLog).toHaveBeenCalledOnce())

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

  it('does not export failed executions and settles failed exports without retrying', async () => {
    const f = fixture()
    f.done(false)
    expect(f.manager.rustContext.export).not.toHaveBeenCalled()
    expect(f.onModelLoadSettled).toHaveBeenCalledOnce()
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
    f.manager.rustContext.export.mockResolvedValueOnce(undefined)
    f.done()
    await vi.waitFor(() => expect(errorLog).toHaveBeenCalledOnce())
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

function triangleGlb(bodyFaces?: string[][]): ModelingAppFile {
  const vertices = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])
  const json = JSON.stringify({
    asset: { version: '2.0' },
    extensionsUsed: ['KITTYCAD_boundary_representation'],
    extensions: {
      KITTYCAD_boundary_representation: {
        curves3D: [],
        faces: bodyFaces?.flat().map((uuid) => ({
          surface: [0, 1],
          extras: { KITTYCAD: { uuid } },
        })),
      },
    },
    scene: 0,
    scenes: [{ nodes: bodyFaces?.map((_, i) => i) ?? [0] }],
    nodes: bodyFaces?.map((_, mesh) => ({ mesh })) ?? [{ mesh: 0 }],
    meshes: (bodyFaces ?? [[undefined]]).map((faces) => ({
      primitives: faces.map((uuid) => ({
        attributes: { POSITION: 0 },
        material: 0,
        extras: uuid && {
          KITTYCAD: { faceIndex: bodyFaces?.flat().indexOf(uuid) },
        },
      })),
    })),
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
