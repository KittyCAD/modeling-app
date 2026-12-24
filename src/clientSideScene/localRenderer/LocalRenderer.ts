import { captureViewportCrossfade } from '@src/clientSideScene/localRenderer/viewportCrossfade'
import { entityReferenceKey } from '@src/lib/kcl/scene/entityReference'
import { fitOrthographicDepthRange } from '@src/clientSideScene/localRenderer/orthographicDepth'
import {
  applyFaceDepthBias,
  exportedFacePlane,
} from '@src/clientSideScene/localRenderer/faceDepthBias'
import {
  buildDrawnFaces,
  type DrawnFaces,
  disposeDrawnFaces,
} from '@src/clientSideScene/localRenderer/faceBatches'
import type {
  EntityReference,
  EntityType,
  OkModelingCmdResponse,
  RegionGetResolvableIntersectionInfo,
} from '@kittycad/lib'
import {
  isPreviewFile,
  MAX_PREVIEW_BYTES,
  type TessellationResponse,
} from '@src/clientSideScene/localRenderer/nativeBrep/protocol'
import type { LocalSelectionCommandHandler } from '@src/clientSideScene/localSelectionCommandProxy'
import {
  LOCAL_WEBGPU_BATCH_FACES,
  LOCAL_WEBGPU_FREEZE_SCENE_MATRICES,
  LOCAL_WEBGPU_GTAO_SAMPLES,
  LOCAL_WEBGPU_GTAO_USE_DENOISE,
  LOCAL_WEBGPU_GTAO_USE_NORMAL_MRT,
  LOCAL_WEBGPU_SKETCH_LINE_WIDTH_PX,
} from '@src/clientSideScene/localRenderer/config'
import {
  getEntityPoints,
  nearbyViewportPixels,
  projectEntityPoint,
} from '@src/clientSideScene/localRenderer/projectEntityPoint'
import {
  EDGE_COLOR,
  EdgeRenderer,
  getBodyEdges,
  getImplicitBodyEdges,
  getSketchLineColor,
  getSketchSegmentEdges,
} from '@src/clientSideScene/localRenderer/EdgeRenderer'
import { createRegionMeshes } from '@src/clientSideScene/localRenderer/sketchRegions'
import { PlaneRenderer } from '@src/clientSideScene/localRenderer/PlaneRenderer'
import { EnvMapLoader } from '@src/clientSideScene/localRenderer/EnvMapLoader'
import { IntegerIdPicker } from '@src/clientSideScene/localRenderer/IntegerIdPicker'
import { HDR_ENV_MAP_URL } from '@src/clientSideScene/localRenderer/maps'
import { SelectionHighlightRenderer } from '@src/clientSideScene/localRenderer/SelectionHighlightRenderer'
import { MbdRenderer } from '@src/clientSideScene/localRenderer/mbd/MbdRenderer'
import type {
  BackgroundNativePreview,
  ImplicitFieldView,
  LocalRendererHost,
} from '@src/clientSideScene/localRenderer/host'
import { meshFromPackedFieldScene } from '@src/clientSideScene/localRenderer/implicit/field'
import { implicitAnnularCapAtPixel } from '@src/clientSideScene/localRenderer/implicit/annularCapPick'
import type { ImplicitAnnularCaps } from '@src/lib/engineConnection/implicitTransport'
import {
  implicitPatternCapRole,
  implicitSketchSupport,
} from '@src/clientSideScene/localRenderer/implicitSketchSupport'
import { createSectionControl } from '@src/lib/implicitSection/sectionControl'
import {
  SceneExecutionEvents,
  type SceneExecutionDoneDetail,
} from '@src/lib/kcl/scene/execution'
import { artifactToEntityRef } from '@src/lang/queryAst'
import {
  getPatternArtifactForCopyId,
  type EngineCommand,
} from '@src/lang/std/artifactGraph'
import { ClientErrorCode, reportClientError } from '@src/lib/clientErrors'
import { DprDetector } from '@src/lib/DprDetector'
import { resetCameraPosition } from '@src/lib/resetCameraPosition'
import {
  type ResolvedTheme,
  Themes,
  getThemeBackgroundColor,
} from '@src/lib/theme'
import {
  GRID_OBJECT_ID,
  GRID_TEXT_OBJECT_ID,
} from '@src/lib/engineConnection/connectionManager'
import { isModelingResponse } from '@src/lib/kcSdkGuards'
import { reportRejection, trap } from '@src/lib/trap'
import { isArray, isNonNullable, isRecord, uuidv4 } from '@src/lib/utils'
import type { PlaneVisibilityMap } from '@src/machines/modelingSharedTypes'
import toast from 'react-hot-toast'
import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  type Camera,
  Color,
  DoubleSide,
  Group,
  Material,
  MathUtils,
  Mesh,
  MeshStandardMaterial,
  NeutralToneMapping,
  type Object3D,
  OrthographicCamera,
  PerspectiveCamera,
  type Plane,
  Scene,
  Texture,
  Vector2,
  Vector3,
} from 'three'
import {
  GLTFLoader,
  type GLTFLoaderPlugin,
  type GLTFParser,
  type GLTFReference,
} from 'three/examples/jsm/loaders/GLTFLoader.js'
import type DenoiseNode from 'three/examples/jsm/tsl/display/DenoiseNode.js'
import { denoise } from 'three/examples/jsm/tsl/display/DenoiseNode.js'
import type GTAONode from 'three/examples/jsm/tsl/display/GTAONode.js'
import { ao } from 'three/examples/jsm/tsl/display/GTAONode.js'
import {
  diffuseColor,
  frontFacing,
  mrt,
  normalView,
  output,
  pass,
  renderGroup,
  select,
  uniform,
  vec3,
  vec4,
} from 'three/tsl'
import {
  MeshStandardNodeMaterial,
  type MeshStandardNodeMaterialParameters,
  type Node,
  type NodeBuilder,
  type PassNode,
  RenderPipeline,
  WebGPURenderer,
} from 'three/webgpu'
import type {
  KITTYCAD_GLTF,
  KITTYCAD_GLTF_BREP,
} from '@src/clientSideScene/localRenderer/KITTYCAD_GLTF'

import {
  PHOSPHOR_EDGE_COLOR,
  RETRO_CAD_EDGE_COLOR,
  modelStyleOutput,
  phosphorOutput,
} from '@src/clientSideScene/localRenderer/viewportStyles'
import type { ViewportRendering } from '@src/lib/settings/viewportRendering'

const ENGINE_MILLIMETERS_TO_GLTF_METERS = 1 / 1000
// About how many Retro CAD grid cells span the model's largest dimension.
const RETRO_CAD_GRID_CELLS = 32

const MODEL_LOAD_ERROR_TOAST_ID = 'local-renderer-model-load-error'

// If the filter selects whole bodies, returns which kind: 'solid3d' (the "Bodies"
// filter) or 'object' (set by commands, also allows planes and regions).
// With any other type alongside it, e.g. ['face', 'object'], returns undefined.
function getBodySelectionType(filter: readonly EntityType[]) {
  const [type] = filter
  return filter.length === 1 && (type === 'object' || type === 'solid3d')
    ? type
    : undefined
}

function addToGroup<K>(groups: Map<K, Mesh[]>, key: K, mesh: Mesh) {
  const group = groups.get(key)
  if (group) {
    group.push(mesh)
  } else {
    groups.set(key, [mesh])
  }
}

// Snap both edges to device pixels. Rounding the width alone can leave the
// browser stretching the canvas by a pixel when a pane starts between pixels.
function viewportSize(canvas: HTMLCanvasElement, pixelRatio: number) {
  const { left, right, top, bottom } = canvas.getBoundingClientRect()
  function span(start: number, end: number) {
    const pixels = Math.round(end * pixelRatio) - Math.round(start * pixelRatio)
    const css = pixels / pixelRatio
    // Three.js floors css * pixelRatio, which can round down to e.g. 633.999…
    return css * pixelRatio < pixels ? css + css * Number.EPSILON : css
  }
  return { width: span(left, right), height: span(top, bottom) }
}

// A frame size in device pixels.
export type FrameSize = { width: number; height: number }

export type ProjectedEntity = {
  id: string
  kind: 'edge' | 'bodyFace' | 'sketchFace'
  x: number
  y: number
  visible: boolean
}

// Changes the camera to the aspect ratio, still showing all it shows now.
function widenCameraToAspect(
  camera: PerspectiveCamera | OrthographicCamera,
  aspect: number
) {
  if (camera instanceof PerspectiveCamera) {
    if (aspect < camera.aspect) {
      // A narrower frame keeps the horizontal view and shows more vertically.
      const halfWidth =
        Math.tan(MathUtils.degToRad(camera.fov / 2)) * camera.aspect
      camera.fov = MathUtils.radToDeg(2 * Math.atan(halfWidth / aspect))
    }
    camera.aspect = aspect
  } else {
    const centerX = (camera.left + camera.right) / 2
    const centerY = (camera.top + camera.bottom) / 2
    const halfWidth = Math.max(
      (camera.right - camera.left) / 2,
      ((camera.top - camera.bottom) / 2) * aspect
    )
    const halfHeight = halfWidth / aspect
    camera.left = centerX - halfWidth
    camera.right = centerX + halfWidth
    camera.top = centerY + halfHeight
    camera.bottom = centerY - halfHeight
  }
  camera.updateProjectionMatrix()
}

/** glTF is Y-up in meters; the shared navigation camera is Z-up in mm. */
function gltfToEngineBounds({ min, max }: Box3) {
  const bounds = new Box3(
    new Vector3(min.x, -max.z, min.y),
    new Vector3(max.x, -min.z, max.y)
  )
  bounds.min.divideScalar(ENGINE_MILLIMETERS_TO_GLTF_METERS)
  bounds.max.divideScalar(ENGINE_MILLIMETERS_TO_GLTF_METERS)
  return bounds
}

// The installed typings omit support for reconstructing normals from depth.
type CreateAmbientOcclusion = (
  depthNode: Node,
  normalNode: Node | null,
  camera: Camera
) => GTAONode
type AmbientOcclusionPipeline = {
  camera: PerspectiveCamera | OrthographicCamera
  pipeline: RenderPipeline
  scenePass: PassNode
  aoPass: GTAONode
  denoisePass: DenoiseNode | null
  denoiseNoiseTexture: Texture | null
}
/** What three.js reports for a lost WebGPU device or WebGL context. */
type DeviceLostInfo = Parameters<WebGPURenderer['onDeviceLost']>[0]
type DisposableGpuDevice = Pick<GPUDevice, 'destroy' | 'queue'>
/** Created together by initialize(), once the renderer is ready. */
type GpuResources = {
  renderer: WebGPURenderer
  device: DisposableGpuDevice | null
  scene: Scene
  envMapLoader: EnvMapLoader
  edgeRenderer: EdgeRenderer
  sketchLineRenderer: EdgeRenderer
  planeRenderer: PlaneRenderer
  integerIdPicker: IntegerIdPicker
  selectionHighlightRenderer: SelectionHighlightRenderer
  mbdRenderer: MbdRenderer
}
/** What LocalWebGPUScene last passed in, through the constructor or a setter. */
type RendererSettings = {
  theme: ResolvedTheme
  enableSSAO: boolean
  viewportRendering: ViewportRendering
  shouldHighlightEdges: boolean
  fixedSizeGrid: boolean
  pickingEnabled: boolean
  defaultPlaneVisibility: PlaneVisibilityMap
}
/** Why the local renderer cannot draw, so the scene can offer streaming instead. */
export interface LocalRendererFailure {
  /** 'initialization': no GPU renderer could start. 'lost': the GPU went away while rendering. */
  kind: 'initialization' | 'lost'
  message: string
}

/** Camera intent when a model arrives; the first load also consumes the host's framing claim. */
type CameraResetRequest = 'requested' | 'automatic'
type CameraFraming =
  | { phase: 'initial-load'; reset: 'host-policy' | CameraResetRequest }
  | {
      phase: 'preview' | 'subsequent-loads'
      reset: 'preserve' | CameraResetRequest
    }

export interface LocalRendererProps {
  theme: ResolvedTheme
  enableSSAO: boolean
  viewportRendering: ViewportRendering
  shouldHighlightEdges: boolean
  fixedSizeGrid: boolean
  backfaceColor: string
  /** isNewModel: the result of a finished execution is now in the scene. */
  onModelLoadSettled?: (isNewModel?: boolean) => void
  onRendererFailed?: (failure: LocalRendererFailure) => void
}

export class LocalRenderer {
  private readonly container: HTMLDivElement
  private readonly host: LocalRendererHost
  private readonly settings: RendererSettings
  private readonly onModelLoadSettled: LocalRendererProps['onModelLoadSettled']
  private readonly onRendererFailed: LocalRendererProps['onRendererFailed']
  private gpu: GpuResources | null = null
  /** Undo what this renderer registered elsewhere; dispose() runs them. */
  private readonly disposers: (() => void)[] = []
  private animationFrameId = -1
  private currentModel: Object3D | null = null
  private appliedImplicitField: ImplicitFieldView | null = null
  private implicitModel: {
    progressive?: 'building' | 'complete' | 'failed'
    omittedBodyIds?: Set<string>
    token: string
    root: Object3D
    firstDraw: PromiseWithResolvers<boolean>
    selectionSettled: PromiseWithResolvers<void>
  } | null = null
  private readonly sectionControl?: ReturnType<typeof createSectionControl>
  private implicitNotice: HTMLDivElement | null = null
  private backgroundNativeRequest: AbortController | null = null
  private backgroundNativeFade?: ReturnType<typeof captureViewportCrossfade>
  private backgroundNativeNotice: HTMLDivElement | null = null
  private backgroundNativeView: {
    scene: Group
    payload: Extract<BackgroundNativePreview, { kind: 'visual' }>
    visibility: Map<Object3D, boolean>
  } | null = null
  private selectionGlbToken: string | null = null
  private readonly implicitRegions = new Map<
    string,
    {
      path?: string
      point: { x: number; y: number }
      intersection?: RegionGetResolvableIntersectionInfo
    }
  >()
  private implicitSelectionAttempt: {
    token: string
    version: number
    generation: number | null
    annularCaps?: Map<string, ImplicitAnnularCaps>
    stage:
      | 'requested'
      | 'received'
      | 'parsed'
      | 'installed'
      | 'field-bodies'
      | 'unavailable'
      | 'failed'
      | 'superseded'
  } | null = null
  private implicitSketchBrep: KITTYCAD_GLTF_BREP | undefined
  private selectionGlbTiming: {
    token: string
    loadStartedAt: number
    receivedAt: number
    parseStartedAt: number
    parsedAt: number
    installedAt: number
    buildMs: number
    bytes: number
  } | null = null
  private fieldSubmission: { token: string; submittedAt: number } | null = null
  private previewCrossfade: {
    canvas: HTMLCanvasElement
    animation: Animation
  } | null = null
  private fileOpenZoomRevision: number
  private pickingSuspendedForPreview = false
  private nativeFinalModelVersion: number | null = null
  private nativePreviewWorker: Worker | null = null
  private nativePreviewBusy = false
  private nativeFinalExportFailed = false
  private nativePreviewUnavailable = false
  private previewSizeLimitReached = false
  private unsupportedPreviewConnectionId: string | undefined

  private get previewExportUnsupported() {
    return (
      this.unsupportedPreviewConnectionId !== undefined &&
      this.unsupportedPreviewConnectionId === this.host.commands.connection?.id
    )
  }
  private nativePreviewFailures = 0
  private nativePreviewTimeout: ReturnType<typeof setTimeout> | undefined
  private nativePreviewNotice: HTMLDivElement | null = null
  private nativePreviewRevision = 0
  private executionPreviewModel: Object3D | null = null
  private pendingExecutionPreview: EngineCommand | null = null
  private executionPreviewTimer: ReturnType<typeof setTimeout> | undefined
  private executionPreviewInFlight = false
  private executionPreviewEnded = false
  private nextExecutionPreviewAt = 0
  /**
   * With LOCAL_WEBGPU_BATCH_FACES, what draws the model, which itself isn't
   * drawn: its faces in batches, its edges and its sketch lines.
   */
  private drawnModel: Group | null = null
  private drawnFaces: DrawnFaces | null = null
  private readonly modelBounds = new Box3()
  private readonly gltfLoader = new GLTFLoader()
  // Shared by all model materials, so a new color doesn't rebuild their shaders.
  // In renderGroup, which is updated in every render: three.js skips unchanged
  // meshes, so they would miss a new color.
  private readonly backfaceColor = uniform(new Color()).setGroup(renderGroup)
  // Shared by all model materials, so a new model size doesn't rebuild their
  // shaders. In renderGroup for the same reason as backfaceColor.
  private readonly retroCadGridSpacing = uniform(0.01).setGroup(renderGroup)
  private readonly modelStyle: ModelStyle = {
    current: () => this.settings.viewportRendering,
    output: (style, lit) =>
      modelStyleOutput(style, this.retroCadGridSpacing, lit),
  }
  private phosphorPipeline: {
    camera: PerspectiveCamera | OrthographicCamera
    pipeline: RenderPipeline
    scenePass: PassNode
  } | null = null
  /** Bumped when an execution starts. Async work started before it is stale. */
  private executionVersion = 0
  private activeFilePath: string | undefined
  private previousSceneGeneration: number | null
  private failedPreviewVersion: number | null = null
  /** The execution whose model has settled; see settle(). */
  private settledVersion = -1
  private initializationFailed = false
  /** The engine scene generation of the model on screen, once it has loaded. */
  private loadedSceneGeneration: number | null = null
  private modelLoad: Promise<void> | undefined
  private cameraFraming: CameraFraming = {
    phase: 'initial-load',
    reset: 'host-policy',
  }
  private camera: PerspectiveCamera | OrthographicCamera | null = null
  private ambientOcclusionRadius = 0.01
  private ambientOcclusionPipeline: AmbientOcclusionPipeline | null = null
  private baseRenderDirty = true
  private depthDirty = true
  private disposed = false
  private readonly frameListeners = new Set<() => void>()
  private readonly lifetime = new AbortController()
  // What the engine last said is selected, kept so that the highlight can be
  // redrawn when the meshes are rebuilt.
  private selectedEntityIds: string[] = []
  private selectionRequestVersion = 0
  private readonly engineEntityReferences = new Map<string, EntityReference>()
  // Several meshes, since periodic surfaces can be split with one face ID.
  private readonly targetsByEntityId = new Map<string, Mesh[]>()
  private readonly facesByBodyMesh = new Map<number, Mesh[]>()
  // Filled in by clicks, since the GLB doesn't have the solids' UUIDs: the engine
  // writes them, but the format crate loses them when it tessellates through
  // HOOPS (map_topology_uuids only restores edges and faces). Once the GLB has
  // them, this can go and faces can be matched to their body by that UUID.
  private readonly bodyFacesById = new Map<string, Mesh[]>()
  private hoveredTarget: Mesh | null = null
  private hoverRequestVersion = 0
  private pointerOverCanvas = false

  constructor(
    container: HTMLDivElement,
    host: LocalRendererHost,
    props: LocalRendererProps
  ) {
    this.container = container
    this.activeFilePath = host.filePath?.()
    this.previousSceneGeneration = host.currentSceneGeneration()
    this.host = host
    this.fileOpenZoomRevision =
      host.sceneInfra.camControls.zoomInteractionRevision
    this.settings = {
      theme: props.theme,
      enableSSAO: props.enableSSAO,
      viewportRendering: props.viewportRendering,
      shouldHighlightEdges: props.shouldHighlightEdges,
      fixedSizeGrid: props.fixedSizeGrid,
      pickingEnabled: false,
      defaultPlaneVisibility: { xy: true, xz: true, yz: true },
    }
    this.onModelLoadSettled = props.onModelLoadSettled
    this.onRendererFailed = props.onRendererFailed
    if (
      import.meta.env.DEV &&
      new URLSearchParams(window.location.search).get('implicitSection') === '1'
    ) {
      this.sectionControl = createSectionControl(
        container,
        (visibilityChanged) => {
          if (visibilityChanged) {
            this.syncSectionVisibility()
            this.clearHover()
            this.rebuildSelectionTargets()
            this.updateSelection()
          }
          // The plane changes only shader uniforms. Camera depth fit stays valid.
          this.baseRenderDirty = true
          this.scheduleRender()
        }
      )
      this.disposers.push(this.sectionControl.dispose)
    }
    this.backfaceColor.value.set(props.backfaceColor)
    const materialPlugin = modelMaterialPlugin(
      this.backfaceColor,
      this.modelStyle
    )
    this.gltfLoader.register(() => materialPlugin)
    this.gltfLoader.register(sharedMaterialsPlugin)

    host.commands.executionBatchPreview = this.captureExecutionPreview
    host.commands.endExecutionPreview = this.endExecutionPreview
    this.disposers.push(() => {
      if (
        host.commands.executionBatchPreview === this.captureExecutionPreview
      ) {
        host.commands.executionBatchPreview = undefined
      }
      if (host.commands.endExecutionPreview === this.endExecutionPreview) {
        host.commands.endExecutionPreview = undefined
      }
    })

    this.disposers.push(() => this.stopNativePreviewWorker())
    this.disposers.push(() => host.sceneInfra.camControls.cancelZoomToFit())
    this.container.style.opacity = '0'
    host.executionEvents.addEventListener(
      SceneExecutionEvents.ExecutionDone,
      this.onExecutionDone
    )
    host.executionEvents.addEventListener(
      SceneExecutionEvents.FileChanged,
      this.onFileChanged
    )
    host.executionEvents.addEventListener(
      SceneExecutionEvents.FileRenamed,
      this.onFileRenamed
    )
    const revision = host.executionRevision
    if (revision) {
      let observed = revision.peek()
      this.disposers.push(
        revision.subscribe((current) => {
          if (current === observed) return
          observed = current
          this.invalidateExecution()
        })
      )
    }
    const dprDetector = new DprDetector(this.updateLocalCamera)
    this.disposers.push(
      () =>
        host.executionEvents.removeEventListener(
          SceneExecutionEvents.FileRenamed,
          this.onFileRenamed
        ),
      () =>
        host.executionEvents.removeEventListener(
          SceneExecutionEvents.FileChanged,
          this.onFileChanged
        ),
      host.onDiagnosticsChanged?.(() => {
        if (!this.isImplicit && !host.executing.peek() && host.hasErrors()) {
          this.failedPreviewVersion = this.executionVersion
          this.settleFailedPreview()
        }
      }) ?? (() => {}),
      () =>
        host.executionEvents.removeEventListener(
          SceneExecutionEvents.ExecutionDone,
          this.onExecutionDone
        ),
      host.executing.subscribe((isExecuting) => {
        if (isExecuting) {
          host.sceneInfra.camControls.cancelZoomToFit()
          this.previousSceneGeneration = host.currentSceneGeneration()
          if (!revision) this.invalidateExecution()
        } else if (this.isImplicit) {
          const field = host.implicitField?.peek()
          if (field?.kind === 'ready' && field.field === null) {
            this.rebuildSelectionTargets()
            this.host.onImplicitSelectionChanged?.(field.token)
            this.invalidateBaseRender()
            this.settle()
          } else {
            this.requestImplicitSelection()
          }
        }
      }),
      host.selectionFilter.subscribe(() => this.rebuildSelectionTargets()),
      host.sceneGeneration.subscribe(() => this.requestImplicitSelection()),
      host.implicitField?.subscribe(this.applyImplicitField) ?? (() => {}),
      host.sceneInfra.baseUnitChange.add(this.syncPlaneScale),
      () => dprDetector.dispose()
    )
    void this.initialize().catch(this.handleInitializationError)
  }

  setFixedSizeGrid(fixedSizeGrid: boolean) {
    if (this.settings.fixedSizeGrid === fixedSizeGrid) return
    this.settings.fixedSizeGrid = fixedSizeGrid
    this.syncPlaneScale()
  }

  setPickingEnabled(enabled: boolean) {
    this.settings.pickingEnabled = enabled
    this.gpu?.integerIdPicker.invalidate()
    if (!enabled) this.clearHover()
  }

  setDefaultPlaneVisibility(visibility: PlaneVisibilityMap) {
    this.settings.defaultPlaneVisibility = { ...visibility }
    this.gpu?.planeRenderer.setDefaultVisibility(visibility)
    this.gpu?.integerIdPicker.invalidate()
    this.clearHover()
    this.updateSelection()
    this.invalidateBaseRender()
  }

  get hasVisibleDefaultPlanes() {
    return Object.values(this.settings.defaultPlaneVisibility).some(Boolean)
  }

  private getPlaneTargets(id: string | null): Mesh[] | null {
    if (!id) return null
    const plane = this.gpu?.planeRenderer.planes.get(id)
    return plane?.group.visible ? plane.meshes : null
  }

  private getSelectedTargets() {
    if (this.implicitPickingBlocked) return []
    return this.selectedEntityIds
      .flatMap((id) => {
        const artifact = this.host.artifacts().get(id)
        return artifact?.type === 'sweep' &&
          !this.bodyFacesById.has(id) &&
          !this.targetsByEntityId.has(id)
          ? artifact.surfaceIds
          : id
      })
      .flatMap(
        (id) =>
          this.bodyFacesById.get(id) ??
          this.getPlaneTargets(id) ??
          this.targetsByEntityId.get(id)
      )
      .filter(isNonNullable)
  }

  // All the meshes of the target's body, or just the target if it isn't on a body.
  private getBodyFaces(target: Mesh) {
    return this.facesByBodyMesh.get(target.userData.bodyMeshIndex) ?? [target]
  }

  private updateSelection() {
    this.gpu?.selectionHighlightRenderer.setSelection(this.getSelectedTargets())
    // Annotations are recoloured in the base scene rather than overlaid.
    if (this.gpu?.mbdRenderer.setSelected(this.selectedEntityIds)) {
      this.invalidateBaseRender()
    }
    this.scheduleRender()
  }

  private readonly clearHover = () => {
    this.hoverRequestVersion++
    this.hoveredTarget = null
    this.gpu?.selectionHighlightRenderer.setHover([])
    if (this.gpu?.mbdRenderer.setHovered(null)) {
      this.invalidateBaseRender()
    }
    this.scheduleRender()
  }

  // What hovering the target highlights: all quadrants of a plane, its whole
  // body with a body filter, otherwise all the meshes of its face, or just the
  // target for edges.
  private getHoverTargets(target: Mesh | null, filter: readonly EntityType[]) {
    // An annotation is recoloured by MbdRenderer instead.
    if (!target || annotationIdOf(target)) {
      return []
    }
    const planeTargets = this.getPlaneTargets(target.name)
    if (planeTargets) {
      return planeTargets
    }
    if (getBodySelectionType(filter)) {
      return this.getBodyFaces(target)
    }
    return this.targetsByEntityId.get(target.userData.faceUuid) ?? [target]
  }

  // Refresh everything that depends on what's pickable when the model or filter changes.
  private rebuildSelectionTargets() {
    const { gpu } = this
    if (!gpu) return
    const { planeRenderer, edgeRenderer, sketchLineRenderer } = gpu
    planeRenderer.updateDefaultPlanes(this.host.defaultPlanes())
    planeRenderer.setDefaultVisibility(this.settings.defaultPlaneVisibility)
    if (this.implicitPickingBlocked) {
      gpu.integerIdPicker.clearModel()
      gpu.selectionHighlightRenderer.clearModel()
      return
    }
    const targets = Array.from(planeRenderer.planes.values()).flatMap(
      ({ meshes }) => meshes
    )

    // Rebuild lookups
    this.targetsByEntityId.clear()
    this.facesByBodyMesh.clear()
    if (this.implicitBodySelectionToken && this.implicitModel) {
      const filter = this.host.selectionFilter.peek()
      const bodyFilter = getBodySelectionType(filter)
      const capTargets = filter.includes('face')
        ? this.implicitSelectionAttempt?.annularCaps
        : undefined
      if (bodyFilter === undefined && !capTargets?.size) {
        gpu.integerIdPicker.clearModel()
        gpu.selectionHighlightRenderer.clearModel()
        this.clearHover()
        return
      }
      const bodies: Mesh[] = []
      this.implicitModel.root.traverse((object) => {
        if (object instanceof Mesh) bodies.push(object)
      })
      gpu.integerIdPicker.setFieldBodies(bodies, (body) => {
        if (bodyFilter === undefined) {
          return capTargets?.has(body.userData.implicitBodyId) ?? false
        }
        const id = this.meshSelectionId(body)
        if (!id || !this.canSelectImplicitBody(id)) return false
        addToGroup(this.targetsByEntityId, id, body)
        return true
      })
      gpu.selectionHighlightRenderer.setTargets(
        Array.from(this.targetsByEntityId.values()).flat()
      )
      this.clearHover()
      this.updateSelection()
      return
    }
    const { drawnFaces } = this
    // The picker draws batched faces from their batches, not one by one.
    // Before they're merged, it has none: picking waits for the merge.
    const faceTargets: Mesh[] = []
    this.currentModel?.traverse((object) => {
      const entityId = this.meshSelectionId(object)
      if ((object as Mesh).isMesh && entityId) {
        const mesh = object as Mesh
        const batched =
          LOCAL_WEBGPU_BATCH_FACES && !object.userData.isSketchRegion
        ;(batched ? faceTargets : targets).push(mesh)
        addToGroup(this.targetsByEntityId, entityId, mesh)
        if (object.userData.bodyMeshIndex !== undefined) {
          addToGroup(this.facesByBodyMesh, object.userData.bodyMeshIndex, mesh)
        }
      }
    })
    const edgeTargets = edgeRenderer.getSelectionTargets()
    const sketchLineTargets = sketchLineRenderer.getSelectionTargets()
    for (const { object } of [...edgeTargets, ...sketchLineTargets]) {
      const reference = object.userData.edgeReference as
        | EntityReference
        | undefined
      const key = reference
        ? entityReferenceKey(reference)
        : object.userData.edgeUuid
      if (key) addToGroup(this.targetsByEntityId, key, object)
    }

    // Pass filtered targets to picker
    const filter = this.host.selectionFilter.peek()
    const isSelectable = (target: Mesh) => this.isSelectable(target, filter)
    gpu.integerIdPicker.setTargets(
      [...targets, ...gpu.mbdRenderer.getPickTargets()].filter(isSelectable),
      // Batched faces block picks behind them on their own.
      LOCAL_WEBGPU_BATCH_FACES ? null : this.currentModel,
      filter.includes('edge')
        ? { source: edgeRenderer.lines, targets: edgeTargets }
        : undefined,
      // Object-selection commands accept paths and helices, not just solids.
      filter.includes('curve') || getBodySelectionType(filter) === 'object'
        ? { source: sketchLineRenderer.lines, targets: sketchLineTargets }
        : undefined,
      drawnFaces
        ? {
            drawn: drawnFaces,
            blockers: this.implicitModel?.omittedBodyIds
              ? this.implicitModel.root.children.filter(
                  (part): part is Mesh =>
                    part instanceof Mesh &&
                    !!this.implicitModel?.omittedBodyIds?.has(
                      part.userData.implicitBodyId
                    )
                )
              : undefined,
            isTarget: (face) =>
              this.meshSelectionId(face) !== undefined && isSelectable(face),
          }
        : undefined
    )

    // All targets, so what's already selected stays highlighted when the filter changes
    gpu.selectionHighlightRenderer.setTargets([
      ...targets,
      ...faceTargets,
      ...edgeTargets.map(({ object }) => object),
      ...sketchLineTargets.map(({ object }) => object),
    ])
    this.clearHover()
    this.updateSelection()
  }

  private meshSelectionId(object: Object3D): string | undefined {
    const { faceUuid, selectionBodyUuid, implicitBodyId } = object.userData
    if (typeof faceUuid === 'string') return faceUuid
    // Some implicit meshes carry a live owner but no scoped topology.
    if (this.isImplicit && typeof selectionBodyUuid === 'string')
      return this.implicitBodyReferenceId(selectionBodyUuid)
    if (this.implicitBodySelectionToken && typeof implicitBodyId === 'string')
      return this.implicitBodyReferenceId(implicitBodyId)
  }

  // Revolve can retain the region ID as the Engine body. The KCL
  // selection must point at the sweep that consumed that exact region.
  private implicitBodyReferenceId(id: string): string {
    const artifacts = this.host.artifacts()
    const path = artifacts.get(id)
    if (path?.type !== 'path' || !path.sweepId) return id
    const sweep = artifacts.get(path.sweepId)
    return sweep?.type === 'sweep' && sweep.pathId === id ? sweep.id : id
  }

  private canSelectImplicitBody(id: string): boolean {
    const artifacts = this.host.artifacts()
    const copy = getPatternArtifactForCopyId(id, artifacts)
    if (!copy) return this.getLocalEntityReference(id)?.type === 'solid3d'
    // The current KCL selection mapper knows the copy index within one
    // engine command. Repeated commands at the same call site can flatten
    // multiple sources into a single array with different indices.
    return !Array.from(artifacts.values()).some(
      (artifact) =>
        artifact.type === 'pattern' &&
        artifact.id !== copy.id &&
        artifact.codeRef.range.every(
          (part, i) => part === copy.codeRef.range[i]
        )
    )
  }

  // Decides if the target can be selected by the currently set filter.
  // Edges and sketch lines are handled in rebuildSelectionTargets.
  private isSelectable(target: Mesh, filter: readonly EntityType[]) {
    if (annotationIdOf(target)) {
      // Like the object filter of named views, which lists annotations.
      return filter.includes('object') || filter.includes('annotation')
    }
    if (this.gpu?.planeRenderer.planes.has(target.name)) {
      // Only "object" filter allows planes ("All", "Faces" and ['object'] but not "Edges" or "Bodies")
      return filter.includes('object')
    }
    const bodyType = getBodySelectionType(filter)
    if (target.userData.isSketchRegion) {
      // A region filter, or object on its own
      return filter.includes('region') || bodyType === 'object'
    }
    if (this.isImplicit && typeof target.userData.faceUuid !== 'string') {
      const id = this.meshSelectionId(target)
      return bodyType !== undefined && !!id && this.canSelectImplicitBody(id)
    }
    return filter.includes('face') || bodyType !== undefined
  }

  private getLocalEntityReference(entityId: string, target?: Mesh | null) {
    if (this.gpu?.planeRenderer.planes.has(entityId)) {
      return { type: 'plane' as const, plane_id: entityId }
    }
    if (this.implicitSelectionToken && this.implicitRegions.has(entityId))
      return { type: 'region' as const, region_id: entityId }
    const artifact = this.host.artifacts().get(entityId)
    if (!artifact) {
      // Pattern faces may be recorded only on the pattern. Require both
      // identities from the current picker's GLB before exposing a face.
      if (this.getImplicitPatternFace(entityId, target))
        return { type: 'face' as const, face_id: entityId }
      return undefined
    }
    return artifactToEntityRef(
      artifact.type,
      entityId,
      artifact.type === 'segment' ? artifact.pathId : undefined
    )
  }

  private getImplicitPatternFace(faceId: string, target?: Mesh | null) {
    const owner = target?.userData.selectionBodyUuid
    if (
      !this.implicitSelectionToken ||
      target?.userData.faceUuid !== faceId ||
      typeof owner !== 'string'
    )
      return
    const matches = [...this.host.artifacts().values()].filter(
      (candidate) =>
        candidate.type === 'pattern' &&
        candidate.copyIds.includes(owner) &&
        candidate.copyFaceIds.includes(faceId)
    )
    const [pattern] = matches
    if (matches.length === 1 && pattern.type === 'pattern')
      return { owner, pattern }
  }

  /**
   * The engine's reference is the complete one: it can describe an edge
   * between two faces of a sweep, and it adds a face's parent body and index.
   * So the engine is asked once per entity and the answer is cached.
   * Only click asks for this, hover doesn't need it (we just highlight the edge by its id).
   */
  private async getEngineEntityReference(entityId: string) {
    const cached = this.engineEntityReferences.get(entityId)
    if (cached) {
      return cached
    }
    const version = this.executionVersion
    const response = await this.host.commands.sendSceneCommand({
      type: 'modeling_cmd_req',
      cmd_id: uuidv4(),
      cmd: { type: 'query_entity_type', entity_id: entityId },
    })
    // An execution started while the engine was answering.
    if (version !== this.executionVersion) {
      return undefined
    }
    // A reply from the engine arrives wrapped in a one-element array
    const single = isArray(response) ? response[0] : response

    if (single && isModelingResponse(single)) {
      const modelingResponse = single.resp.data.modeling_response
      if (modelingResponse.type === 'query_entity_type') {
        const reference = modelingResponse.data.reference
        this.engineEntityReferences.set(entityId, reference)
        return reference
      }
    }
  }

  /**
   * The engine holds the selection: the app tells it which references are
   * selected and it turns them into entity IDs. Those IDs are what is
   * highlighted here, so the engine is asked for them whenever a command
   * changes the selection.
   */
  private async syncSelectionFromEngine() {
    const version = ++this.selectionRequestVersion
    // Lets the command that changed the selection be sent first, and lets only
    // the last command of a burst ask.
    await Promise.resolve()
    if (version !== this.selectionRequestVersion || this.isImplicit) {
      return
    }
    const response = await this.host.commands.sendSceneCommand({
      type: 'modeling_cmd_req',
      cmd_id: uuidv4(),
      cmd: { type: 'select_get' },
    })
    // The selection changed again while the engine was answering.
    if (
      this.disposed ||
      this.isImplicit ||
      version !== this.selectionRequestVersion
    ) {
      return
    }
    // A reply from the engine arrives wrapped in a one-element array
    const single = isArray(response) ? response[0] : response

    if (single && isModelingResponse(single)) {
      const modelingResponse = single.resp.data.modeling_response
      if (modelingResponse.type === 'select_get') {
        this.selectedEntityIds = modelingResponse.data.entity_ids
        this.updateSelection()
      }
    }
  }

  private readonly handleLocalSelectionCommand: LocalSelectionCommandHandler =
    async (command, { streamDimensions }) => {
      if (command.type !== 'modeling_cmd_req') return null
      const { cmd } = command
      if (
        this.isImplicit &&
        (cmd.type === 'region_get_query_point' ||
          cmd.type === 'entity_get_parent_id' ||
          cmd.type === 'region_get_resolvable_intersection_info')
      ) {
        if (
          !this.implicitSelectionToken ||
          this.host.executing.peek() ||
          !this.isLoadedSceneCurrent() ||
          this.sectionActive
        )
          return {}
        const region = this.implicitRegions.get(
          cmd.type === 'entity_get_parent_id' ? cmd.entity_id : cmd.region_id
        )
        if (!region) return {}
        const response =
          cmd.type === 'region_get_query_point'
            ? {
                type: 'region_get_query_point' as const,
                data: { query_point: region.point },
              }
            : cmd.type === 'entity_get_parent_id'
              ? region.path && {
                  type: 'entity_get_parent_id' as const,
                  data: { entity_id: region.path },
                }
              : region.intersection && {
                  type: 'region_get_resolvable_intersection_info' as const,
                  data: region.intersection,
                }
        if (!response) return {}
        return {
          websocketResponse: {
            success: true,
            request_id: command.cmd_id,
            resp: { type: 'modeling', data: { modeling_response: response } },
          },
        }
      }
      if (
        cmd.type !== 'highlight_set_entity' &&
        cmd.type !== 'query_entity_type_with_point'
      )
        return null
      const isHover = cmd.type === 'highlight_set_entity'
      const controls = this.host.sceneInfra.camControls
      if (
        !this.settings.pickingEnabled ||
        this.implicitPickingBlocked ||
        this.pickingSuspendedForPreview ||
        this.host.executing.peek() ||
        // The old model stays on screen until the new one has loaded,
        // but don't allow hover/picking if the new model is already downloading.
        (this.currentModel !== null && !this.isLoadedSceneCurrent()) ||
        !this.facesPickable ||
        controls.isDragging ||
        (isHover &&
          (!this.pointerOverCanvas || controls.hoverPickingDisabled)) ||
        (!isHover && controls.wasDragging) ||
        !this.camera
      )
        return {}
      this.prepareDepth()
      const requestVersion = isHover
        ? ++this.hoverRequestVersion
        : this.hoverRequestVersion
      const executionVersion = this.executionVersion
      const filter = this.host.selectionFilter.peek()
      const result = await this.gpu?.integerIdPicker.pick({
        ...cmd.selected_at_window,
        streamWidth: streamDimensions.width,
        streamHeight: streamDimensions.height,
        camera: this.camera,
      })

      if (
        this.disposed ||
        this.implicitPickingBlocked ||
        !this.settings.pickingEnabled ||
        this.pickingSuspendedForPreview ||
        this.host.executing.peek() ||
        executionVersion !== this.executionVersion ||
        result?.stale ||
        (isHover && requestVersion !== this.hoverRequestVersion)
      )
        return {}
      let target = result?.target ?? null
      let fieldFace: string | undefined
      if (
        this.implicitBodySelectionToken &&
        !getBodySelectionType(filter) &&
        result?.fieldPixelNdc &&
        target
      ) {
        const body = this.implicitSelectionAttempt?.annularCaps?.get(
          target.userData.implicitBodyId
        )
        if (body && this.camera) {
          const face = implicitAnnularCapAtPixel(
            this.camera,
            result.fieldPixelNdc,
            body
          )
          const artifact = face ? this.host.artifacts().get(face) : undefined
          if (
            artifact?.type === 'cap' &&
            artifact.sweepId === this.implicitBodyReferenceId(body.body_id)
          )
            fieldFace = artifact.id
        }
        // A field proxy cannot highlight an individual trimmed face.
        target = null
      }
      const annotationId = annotationIdOf(target)
      const bodyId =
        this.isImplicit &&
        getBodySelectionType(filter) &&
        typeof target?.userData.faceUuid !== 'string' &&
        (typeof target?.userData.selectionBodyUuid === 'string' ||
          typeof target?.userData.implicitBodyId === 'string')
          ? this.meshSelectionId(target)
          : undefined
      const entityId =
        fieldFace ||
        annotationId ||
        (typeof target?.userData.edgeUuid === 'string' &&
          target.userData.edgeUuid) ||
        bodyId ||
        (typeof target?.userData.faceUuid === 'string' &&
          target.userData.faceUuid) ||
        (target && this.gpu?.planeRenderer.planes.has(target.name)
          ? target.name
          : null)
      if (isHover) {
        if (this.hoveredTarget !== target) {
          this.hoveredTarget = target
          this.gpu?.selectionHighlightRenderer.setHover(
            this.getHoverTargets(target, filter)
          )
          if (this.gpu?.mbdRenderer.setHovered(annotationId ?? null)) {
            this.invalidateBaseRender()
          }
          this.scheduleRender()
        }
        return {
          unreliableModelingResponse: {
            type: 'highlight_set_entity',
            data: { entity_id: entityId },
          },
        }
      }
      // The artifact graph already has an annotation's reference.
      const edgeReference = target?.userData.edgeReference as
        | EntityReference
        | undefined
      let reference: EntityReference | undefined =
        edgeReference ??
        (bodyId
          ? { type: 'solid3d', solid3d_id: bodyId }
          : annotationId
            ? { type: 'annotation', annotation_id: annotationId }
            : entityId
              ? this.isImplicit
                ? this.getLocalEntityReference(entityId, target)
                : ((await this.getEngineEntityReference(entityId)) ??
                  this.getLocalEntityReference(entityId))
              : undefined)
      if (
        executionVersion !== this.executionVersion ||
        filter !== this.host.selectionFilter.peek()
      ) {
        return {}
      }
      if (bodyId && target && reference?.type === 'solid3d') {
        this.bodyFacesById.set(bodyId, this.getBodyFaces(target))
      }
      // With a body filter, a picked face stands for its whole body.
      if (reference?.type === 'face' && getBodySelectionType(filter)) {
        const bodyId = this.isImplicit
          ? (target?.userData.selectionBodyUuid as string | undefined)
          : reference.topology_fallback?.parent_id
        if (bodyId) {
          reference = { type: 'solid3d', solid3d_id: bodyId }
          if (target) {
            this.bodyFacesById.set(bodyId, this.getBodyFaces(target))
          }
        } else {
          reference = undefined
          trap(new Error('Could not find the body of the selected face'))
        }
      }
      const response = {
        type: 'query_entity_type_with_point',
        data: { reference },
      } satisfies Extract<
        OkModelingCmdResponse,
        { type: 'query_entity_type_with_point' }
      >
      return {
        modelingResponse: { type: response.type, data: { ...response.data } },
        websocketResponse: {
          success: true,
          request_id: command.cmd_id,
          resp: { type: 'modeling', data: { modeling_response: response } },
        },
      }
    }

  /**
   * With LOCAL_WEBGPU_BATCH_FACES, the picker draws the faces from their
   * batches, so they can't be picked if merging them failed.
   */
  private get facesPickable() {
    return (
      !LOCAL_WEBGPU_BATCH_FACES ||
      !this.currentModel ||
      this.drawnFaces !== null
    )
  }

  /**
   * Whether the last execution's model has loaded and its faces can be picked,
   * which they can't if merging them failed. End-to-end tests wait for this
   * before they click. A renderer that has failed or been disposed has
   * nothing to wait for.
   */
  get isModelSettled() {
    const field = this.host.implicitField?.peek()
    return (
      this.disposed ||
      this.initializationFailed ||
      (field?.kind !== 'pending' &&
        (!field ||
          field.kind !== 'ready' ||
          !field.field ||
          !this.implicitModel ||
          this.fieldSubmission?.token === field.token) &&
        !this.host.executing.peek() &&
        this.settledVersion === this.executionVersion &&
        this.facesPickable)
    )
  }

  private get isImplicit() {
    return this.host.implicitField?.peek() != null
  }

  /** A null capability means GPU initialization is still in progress. */
  get implicitFieldSupported(): boolean | null {
    if (this.disposed || this.initializationFailed) return false
    return this.gpu ? this.gpu.device !== null : null
  }

  get implicitSelectionToken() {
    if (this.backgroundNativeView) return null
    const field = this.host.implicitField?.peek()
    return field?.kind === 'ready' && this.selectionGlbToken === field.token
      ? this.selectionGlbToken
      : null
  }

  /** Wait only for this displayed revision's topology to become available. */
  async waitForImplicitSelection(signal?: AbortSignal): Promise<boolean> {
    const field = this.host.implicitField?.peek()
    if (this.disposed || signal?.aborted || field?.kind !== 'ready')
      return false
    const current = () =>
      !this.disposed &&
      !signal?.aborted &&
      field === this.host.implicitField?.peek() &&
      this.implicitSelectionToken === field.token &&
      this.isLoadedSceneCurrent()
    if (current()) return true
    if (!this.host.loadImplicitSelection) return false

    const result = Promise.withResolvers<boolean>()
    const cancel = () => result.resolve(false)
    const lifetime = AbortSignal.any(
      [signal, this.lifetime.signal].filter(
        (item): item is AbortSignal => item !== undefined
      )
    )
    // A ready field can precede the first progressive mesh. Wait for that
    // revision's own draw and picker rather than using the previous model.
    const waitForModel = () => {
      const model = this.implicitModel
      if (model?.token !== field.token) return
      stopFrames()
      void model.selectionSettled.promise.then(() => result.resolve(current()))
    }
    const stopFrames = this.subscribeFrames(waitForModel)
    const stopField = this.host.implicitField?.subscribe((latest) => {
      if (latest !== field) cancel()
    })
    const timer = setTimeout(cancel, 15_000)
    lifetime.addEventListener('abort', cancel, { once: true })
    waitForModel()
    try {
      return await result.promise
    } finally {
      clearTimeout(timer)
      lifetime.removeEventListener('abort', cancel)
      stopField?.()
      stopFrames()
    }
  }

  /** Current field body picks supply solid owners, without a topology lease. */
  get implicitBodySelectionToken() {
    if (this.backgroundNativeView) return null
    const field = this.host.implicitField?.peek()
    const attempt = this.implicitSelectionAttempt
    return field?.kind === 'ready' &&
      attempt?.stage === 'field-bodies' &&
      attempt.token === field.token &&
      attempt.token === this.implicitModel?.token &&
      attempt.version === this.executionVersion &&
      attempt.generation === this.host.sceneGeneration.peek()
      ? attempt.token
      : null
  }

  /** Only the matching loaded selection result can supply a sketch frame. */
  getImplicitSketchSupport(faceId: string) {
    if (
      this.disposed ||
      !this.implicitSelectionToken ||
      this.sectionActive ||
      !this.isLoadedSceneCurrent() ||
      this.host.executing.peek() ||
      !this.implicitSketchBrep
    )
      return
    const meshes = this.targetsByEntityId.get(faceId)
    if (meshes?.length !== 1 || !meshes[0].userData.selectionBodyUuid) return
    const support = implicitSketchSupport(
      this.implicitSketchBrep,
      faceId,
      meshes[0]
    )
    if (!support) return
    if (this.host.artifacts().has(faceId))
      return { ...support, patternCap: undefined }

    const copy = this.getImplicitPatternFace(faceId, meshes[0])
    const field = this.host.implicitField?.peek()
    if (!copy || field?.kind !== 'ready' || !field.field) return

    const { pattern, owner } = copy
    // Multiple pattern commands at one source range can populate one flattened
    // KCL array. Their command-local indices are insufficient to edit it.
    for (const candidate of this.host.artifacts().values()) {
      if (
        candidate.type === 'pattern' &&
        candidate.id !== pattern.id &&
        candidate.codeRef.range.every(
          (coordinate, i) => coordinate === pattern.codeRef.range[i]
        )
      )
        return
    }
    const role = implicitPatternCapRole(field.field, owner, support.plane)
    if (!role) return
    return {
      ...support,
      patternCap: {
        pattern,
        owner,
        index: pattern.copyIds.indexOf(owner) + 1,
        role,
      },
    }
  }

  /** Diagnostics for distinguishing a decoded GLB from an installed picker model. */
  get implicitSelectionLoad() {
    return this.implicitSelectionAttempt
  }

  get implicitSelectionTiming() {
    return this.implicitSelectionToken ? this.selectionGlbTiming : null
  }

  private get sectionActive() {
    return this.isImplicit && this.sectionControl?.enabled === true
  }

  private get implicitPickingBlocked() {
    const field = this.appliedImplicitField
    return (
      this.backgroundNativeView !== null ||
      this.sectionActive ||
      (this.isImplicit &&
        !(field?.kind === 'ready' && field.field === null) &&
        !this.implicitSelectionToken &&
        !this.implicitBodySelectionToken)
    )
  }

  private syncSectionVisibility() {
    if (this.implicitModel?.progressive) {
      this.implicitModel.root.visible =
        this.appliedImplicitField?.kind === 'ready'
      return
    }
    if (!this.sectionControl) return
    const ready = this.appliedImplicitField?.kind === 'ready'
    const showGlb = ready && !this.sectionActive
    if (this.currentModel) this.currentModel.visible = showGlb
    if (this.drawnModel) this.drawnModel.visible = showGlb
    if (this.implicitModel)
      this.implicitModel.root.visible =
        ready && (!this.currentModel || this.sectionActive)
    this.gpu?.mbdRenderer.setVisible(!this.sectionActive)
  }

  /** A viewport draw submission, before compositor presentation. */
  get implicitFieldSubmission() {
    return this.fieldSubmission
  }

  /** Reports that the execution's model has loaded. */
  private settle(isNewModel?: boolean) {
    this.settledVersion = this.executionVersion
    this.onModelLoadSettled?.(isNewModel)
  }

  private get backgroundColor() {
    return this.settings.viewportRendering === 'default'
      ? getThemeBackgroundColor(this.settings.theme)
      : 'rgb(0, 0, 0)'
  }

  /** Retro CAD and Phosphor always draw on black, so they use the dark theme's foregrounds. */
  private get viewportTheme(): ResolvedTheme {
    return this.settings.viewportRendering === 'default'
      ? this.settings.theme
      : Themes.Dark
  }

  private applyTheme() {
    const theme = this.viewportTheme
    this.gpu?.selectionHighlightRenderer.setBackgroundColor(
      this.backgroundColor
    )
    this.gpu?.planeRenderer.setTheme(theme)
    this.gpu?.sketchLineRenderer.setColor(getSketchLineColor(theme))
    this.gpu?.mbdRenderer.setTheme(theme)
  }

  /**
   * Model materials compile the style into their shaders, so they need new
   * ones. Every model material that is drawn is in the scene.
   */
  private rebuildModelShaders() {
    this.gpu?.scene.traverse((object) => {
      const { material } = object as Mesh
      if (material instanceof ModelMaterial) {
        material.needsUpdate = true
      }
    })
  }

  // Edges always show in the stylized modes, which draw them in their own color.
  private applyEdgeStyle() {
    const { viewportRendering, shouldHighlightEdges } = this.settings
    const edgeRenderer = this.gpu?.edgeRenderer
    if (!edgeRenderer) return
    edgeRenderer.setVisible(
      shouldHighlightEdges || viewportRendering !== 'default'
    )
    edgeRenderer.setColor(
      viewportRendering === 'retrocad'
        ? RETRO_CAD_EDGE_COLOR
        : viewportRendering === 'phosphor'
          ? PHOSPHOR_EDGE_COLOR
          : EDGE_COLOR
    )
  }

  setViewportRendering(viewportRendering: ViewportRendering) {
    if (this.settings.viewportRendering === viewportRendering) return
    this.settings.viewportRendering = viewportRendering
    this.rebuildModelShaders()
    this.applyTheme()
    this.applyEdgeStyle()
    this.disposeAmbientOcclusionPipeline()
    this.disposePhosphorPipeline()
    this.invalidateBaseRender()
  }

  /**
   * Whether the loaded model is the scene of the last finished execution.
   * The host can finish execution before publishing the artifact graph, so prefer
   * its current execution generation over the published generation.
   */
  isLoadedSceneCurrent() {
    return (
      (!this.isImplicit || this.implicitSelectionToken !== null) &&
      this.activeFilePath === this.host.filePath?.() &&
      this.loadedSceneGeneration ===
        (this.host.currentSceneGeneration() ?? this.host.sceneGeneration.peek())
    )
  }

  isNativeModelReady() {
    return (
      !this.disposed &&
      this.gpu !== null &&
      !this.isImplicit &&
      this.currentModel !== null &&
      this.isLoadedSceneCurrent() &&
      !this.pickingSuspendedForPreview &&
      this.targetsByEntityId.size > 0
    )
  }

  setTheme(theme: ResolvedTheme) {
    if (this.settings.theme === theme) return
    this.settings.theme = theme
    this.applyTheme()
    this.invalidateBaseRender()
  }

  setEnableSSAO(enableSSAO: boolean) {
    if (this.settings.enableSSAO === enableSSAO) {
      return
    }

    this.settings.enableSSAO = enableSSAO
    // render() rebuilds the pipeline if SSAO is turned back on.
    if (!enableSSAO) {
      this.disposeAmbientOcclusionPipeline()
    }
    this.invalidateBaseRender()
  }

  setEdgeHighlighting(shouldHighlightEdges: boolean) {
    if (this.settings.shouldHighlightEdges === shouldHighlightEdges) {
      return
    }

    this.settings.shouldHighlightEdges = shouldHighlightEdges
    this.applyEdgeStyle()
    this.invalidateBaseRender()
  }

  setBackfaceColor(backfaceColor: string) {
    this.backfaceColor.value.set(backfaceColor)
    this.invalidateBaseRender()
  }

  dispose() {
    this.cancelDeferredPreview()
    if (this.disposed) {
      return
    }

    this.disposed = true
    this.clearBackgroundNativePreview()
    if (this.host.meshPass) this.host.meshPass.value = null
    this.lifetime.abort()
    this.frameListeners.clear()
    for (const dispose of this.disposers.splice(0)) {
      dispose()
    }
    this.container.style.opacity = '0'
    this.clearModel()
    if (this.animationFrameId !== -1) {
      cancelAnimationFrame(this.animationFrameId)
      this.animationFrameId = -1
    }
    this.disposeAmbientOcclusionPipeline()
    this.disposePhosphorPipeline()
    const { gpu } = this
    this.gpu = null
    if (gpu) {
      gpu.planeRenderer.dispose()
      gpu.edgeRenderer.dispose()
      gpu.sketchLineRenderer.dispose()
      gpu.integerIdPicker.dispose()
      gpu.selectionHighlightRenderer.dispose()
      gpu.mbdRenderer.dispose()
      gpu.envMapLoader.dispose()
      gpu.renderer.domElement.remove()
      // The renderer frees its resources asynchronously, so the device has to outlive that.
      gpu.renderer
        .dispose()
        .then(() => gpu.device?.destroy())
        .catch(reportRejection)
    }
    this.camera = null
  }

  private readonly syncPlaneScale = () => {
    const { camControls, baseUnitMultiplier } = this.host.sceneInfra
    // Match the engine's fixed grid: ten file units, expressed in decimeters.
    // baseUnitMultiplier converts one file unit to mm; 100 mm = one dm.
    const fixedGridScale = this.settings.fixedSizeGrid
      ? (10 * baseUnitMultiplier) / 100
      : undefined
    const distance = camControls.camera.position.distanceTo(camControls.target)
    this.gpu?.planeRenderer.updateScale(distance, fixedGridScale)
    this.gpu?.integerIdPicker.invalidate()
    this.invalidateBaseRender()
  }

  private readonly updateLocalCamera = () => {
    const cameraControls = this.host.sceneInfra.camControls
    if (cameraControls.isDragging) {
      // Dragging should clear hover, but mouse scroll shouldn't (to avoid flickering when over a plane)
      this.clearHover()
    }
    const sharedCamera = cameraControls.camera
    const sharedTarget = cameraControls.target
    this.syncPlaneScale()
    if (!this.camera) {
      return
    }

    const position = convertEngineWorldVectorToGltfWorld(
      sharedCamera.position,
      ENGINE_MILLIMETERS_TO_GLTF_METERS
    )
    const target = convertEngineWorldVectorToGltfWorld(
      sharedTarget,
      ENGINE_MILLIMETERS_TO_GLTF_METERS
    )
    const up = convertEngineWorldVectorToGltfWorld(sharedCamera.up)

    if (
      sharedCamera instanceof PerspectiveCamera &&
      !(this.camera instanceof PerspectiveCamera)
    ) {
      this.camera = new PerspectiveCamera()
    } else if (
      sharedCamera instanceof OrthographicCamera &&
      !(this.camera instanceof OrthographicCamera)
    ) {
      this.camera = new OrthographicCamera()
    }

    this.camera.layers.mask = sharedCamera.layers.mask
    this.camera.position.copy(position)
    this.camera.up.copy(up)
    // Preserve the shared clip range, including a negative orthographic near plane.
    this.camera.near = sharedCamera.near * ENGINE_MILLIMETERS_TO_GLTF_METERS
    this.camera.far = sharedCamera.far * ENGINE_MILLIMETERS_TO_GLTF_METERS

    if (
      sharedCamera instanceof PerspectiveCamera &&
      this.camera instanceof PerspectiveCamera
    ) {
      this.camera.fov = sharedCamera.fov
      this.camera.aspect =
        Math.max(this.container.clientWidth, 1) /
        Math.max(this.container.clientHeight, 1)
    } else if (
      sharedCamera instanceof OrthographicCamera &&
      this.camera instanceof OrthographicCamera
    ) {
      this.camera.left = sharedCamera.left * ENGINE_MILLIMETERS_TO_GLTF_METERS
      this.camera.right = sharedCamera.right * ENGINE_MILLIMETERS_TO_GLTF_METERS
      this.camera.top = sharedCamera.top * ENGINE_MILLIMETERS_TO_GLTF_METERS
      this.camera.bottom =
        sharedCamera.bottom * ENGINE_MILLIMETERS_TO_GLTF_METERS
      this.camera.zoom = sharedCamera.zoom
    }

    this.camera.lookAt(target)
    this.camera.updateProjectionMatrix()
    this.camera.updateMatrixWorld(true)
    this.gpu?.integerIdPicker.invalidate()
    this.invalidateBaseRender()
  }

  private readonly handleInitializationError = (error: unknown) => {
    this.host.initialNativeModel?.settle(
      error instanceof Error ? error : new Error(String(error))
    )
    if (this.disposed) return
    this.initializationFailed = true
    console.error('[LocalRenderer] initialization failed', error)
    reportRejection(error)
    void reportClientError({
      code: ClientErrorCode.LocalRendererFailure,
      message: 'Local renderer failed: initialization',
      error,
      dedupeKey: 'LocalRenderer:initialization',
      extra: { kind: 'initialization' },
    })
    this.onRendererFailed?.({
      kind: 'initialization',
      message: error instanceof Error ? error.message : String(error),
    })
  }

  private readonly handleDeviceLost = (info: DeviceLostInfo) => {
    this.host.initialNativeModel?.settle(new Error(info.message))
    // three.js ignores the loss that dispose() causes, but the scene may be gone.
    if (this.disposed) return
    console.error('[LocalRenderer] GPU device lost', info)
    void reportClientError({
      code: ClientErrorCode.LocalRendererFailure,
      message: 'Local renderer failed: lost',
      dedupeKey: 'LocalRenderer:lost',
      extra: {
        kind: 'lost',
        api: info.api,
        reason: info.reason,
        message: info.message,
      },
    })
    // Stop rendering, so a later execution can't save a blank project thumbnail.
    this.dispose()
    this.onRendererFailed?.({ kind: 'lost', message: info.message })
  }

  private configureAmbientOcclusion(
    aoPass: GTAONode,
    denoisePass?: DenoiseNode | null
  ) {
    aoPass.radius.value = this.ambientOcclusionRadius
    aoPass.thickness.value = this.ambientOcclusionRadius * 3
    //aoPass.distanceFallOff.value = 0.5
    aoPass.scale.value = 1
    aoPass.samples.value = LOCAL_WEBGPU_GTAO_SAMPLES
    if (denoisePass) {
      denoisePass.depthPhi.value = this.ambientOcclusionRadius * 3
    }
  }

  private disposePhosphorPipeline() {
    this.phosphorPipeline?.pipeline.dispose()
    this.phosphorPipeline?.scenePass.dispose()
    this.phosphorPipeline = null
  }

  private disposeAmbientOcclusionPipeline() {
    this.ambientOcclusionPipeline?.pipeline.dispose()
    this.ambientOcclusionPipeline?.scenePass.dispose()
    this.ambientOcclusionPipeline?.aoPass.dispose()
    this.ambientOcclusionPipeline?.denoiseNoiseTexture?.dispose()
    this.ambientOcclusionPipeline?.denoisePass?.dispose()
    this.ambientOcclusionPipeline = null
  }

  private updateAmbientOcclusionScale(modelBounds: Box3) {
    if (modelBounds.isEmpty()) {
      return
    }

    const size = modelBounds.getSize(new Vector3())
    const modelScale = Math.max(size.x, size.y, size.z)
    if (!Number.isFinite(modelScale) || modelScale <= 0) {
      return
    }

    // Local geometry is expressed in meters. Keep the sampling radius
    // proportional to the part instead of GTAO's room-scale default.
    this.ambientOcclusionRadius = Math.max(modelScale * 0.5, 0.00001)
    this.retroCadGridSpacing.value = niceStep(modelScale / RETRO_CAD_GRID_CELLS)
    if (this.ambientOcclusionPipeline) {
      this.configureAmbientOcclusion(
        this.ambientOcclusionPipeline.aoPass,
        this.ambientOcclusionPipeline.denoisePass
      )
    }
  }

  // Before drawing or picking.
  private prepareDepth() {
    const { camera, gpu } = this
    if (camera && gpu) {
      // Before the depth range is fitted, which includes the annotations
      // where they are drawn. The shared camera, because fitting an
      // orthographic depth range moves this one.
      const controls = this.host.sceneInfra.camControls
      gpu.mbdRenderer.updateView(
        camera,
        controls.camera.position.distanceTo(controls.target)
      )
    }
    if (!this.depthDirty) return
    this.depthDirty = false
    if (!gpu || !(camera instanceof OrthographicCamera)) return
    const depthBounds = this.executionPreviewModel
      ? new Box3().setFromObject(this.executionPreviewModel)
      : this.modelBounds.clone()
    // Reference planes change size with zoom. Include their actual drawn
    // bounds (and labels), while keeping model bounds cached across frames.
    depthBounds.union(gpu.planeRenderer.getDrawnBounds())
    // Annotations can sit well outside the model.
    if (!this.executionPreviewModel)
      depthBounds.union(gpu.mbdRenderer.getBounds())
    fitOrthographicDepthRange(camera, depthBounds)
    gpu.integerIdPicker.invalidate()
  }

  // Draws at the viewport's size, or at the given size in device pixels.
  private render(size?: FrameSize) {
    const { camera, gpu } = this
    if (!camera || !gpu) {
      return false
    }
    const { renderer, scene, selectionHighlightRenderer } = gpu
    const pixelRatio = size ? 1 : window.devicePixelRatio
    const { width, height } =
      size ?? viewportSize(renderer.domElement, pixelRatio)
    if (width === 0 || height === 0) {
      return false
    }
    if (
      renderer.domElement.width !== Math.floor(width * pixelRatio) ||
      renderer.domElement.height !== Math.floor(height * pixelRatio) ||
      renderer.getPixelRatio() !== pixelRatio
    ) {
      renderer.setDrawingBufferSize(width, height, pixelRatio)
    }

    this.prepareDepth()

    const baseRendered = selectionHighlightRenderer.beginFrame(
      this.baseRenderDirty
    )
    if (baseRendered) {
      if (LOCAL_WEBGPU_FREEZE_SCENE_MATRICES) {
        gpu.planeRenderer.updateMatrixWorld()
      }
      // Thumbnails are drawn without SSAO. Its scene, AO and denoise passes
      // draw into textures that three.js redraws only once per animation
      // frame. A thumbnail is drawn in the same frame as the viewport, but at
      // another size and with a wider camera, so SSAO would reuse the
      // viewport's textures: the thumbnail would show the viewport's view
      // stretched to its own size.
      // Making the passes redraw on every render does not work: the scene pass
      // then also redraws inside the AO pass's own render, which clears to
      // opaque white, and the viewport background turns white. Starting a new
      // animation frame for the thumbnail works, but only through three.js's
      // private renderer._nodes which felt wrong to call.
      // Simplest solution: draw thumbnails without SSAO. If this becomes a problem
      // revisit the above options.
      const { viewportRendering } = this.settings
      if (viewportRendering === 'phosphor' && !size) {
        if (this.phosphorPipeline?.camera !== camera) {
          this.disposePhosphorPipeline()
          const scenePass = pass(scene, camera)
          const pipeline = new RenderPipeline(renderer)
          pipeline.outputColorTransform = false
          pipeline.outputNode = phosphorOutput(scenePass.getTextureNode())
          this.phosphorPipeline = { camera, pipeline, scenePass }
        }
        this.phosphorPipeline.pipeline.render()
      } else if (
        !this.settings.enableSSAO ||
        size ||
        viewportRendering !== 'default'
      ) {
        renderer.render(scene, camera)
      } else {
        if (this.ambientOcclusionPipeline?.camera !== camera) {
          this.disposeAmbientOcclusionPipeline()

          // GTAO expects a regular depth texture. The renderer itself can keep
          // using MSAA, but this intermediate pass must be single-sampled.
          const scenePass = pass(scene, camera, {
            samples: 0,
          })
          if (LOCAL_WEBGPU_GTAO_USE_NORMAL_MRT) {
            scenePass.setMRT(
              mrt({
                output,
                normal: normalView,
              })
            )
          }
          const scenePassColor = LOCAL_WEBGPU_GTAO_USE_NORMAL_MRT
            ? scenePass.getTextureNode('output')
            : scenePass.getTextureNode()
          const scenePassNormal = LOCAL_WEBGPU_GTAO_USE_NORMAL_MRT
            ? scenePass.getTextureNode('normal')
            : null
          const scenePassDepth = scenePass.getTextureNode('depth')
          const aoPass = (ao as CreateAmbientOcclusion)(
            scenePassDepth,
            scenePassNormal,
            camera
          )
          aoPass.resolutionScale = 0.5
          const denoisePass = LOCAL_WEBGPU_GTAO_USE_DENOISE
            ? denoise(
                aoPass.getTextureNode(),
                scenePassDepth,
                scenePassNormal as Node,
                camera
              )
            : null
          const denoiseNoiseTexture = denoisePass
            ? (denoisePass.noiseNode as unknown as { value: Texture }).value
            : null
          this.configureAmbientOcclusion(aoPass, denoisePass)

          const pipeline = new RenderPipeline(renderer)
          pipeline.outputColorTransform = false
          // DenoiseNode produces vec4, but the bundled declaration omits its
          // TempNode output type.
          const aoOutput = denoisePass
            ? vec4(denoisePass as unknown as Node<'vec4'>)
            : aoPass.getTextureNode()
          // Preserve some indirect light even at maximum occlusion while leaving
          // enough contrast to make the setting visibly effective.
          const ambientOcclusion = aoOutput.r.mul(0.8).add(0.2)
          pipeline.outputNode = scenePassColor.mul(
            vec4(vec3(ambientOcclusion), 1)
          )

          this.ambientOcclusionPipeline = {
            camera,
            pipeline,
            scenePass,
            aoPass,
            denoisePass,
            denoiseNoiseTexture,
          }
        }

        this.ambientOcclusionPipeline.pipeline.render()
      }
      selectionHighlightRenderer.cacheBaseFrame()
      this.baseRenderDirty = false
    }

    selectionHighlightRenderer.render(
      camera,
      !this.implicitPickingBlocked && !this.executionPreviewModel
    )
    return true
  }

  subscribeFrames(listener: () => void) {
    this.frameListeners.add(listener)
    return () => this.frameListeners.delete(listener)
  }

  getPickView() {
    const { gpu, camera, executionVersion, currentModel } = this
    if (
      this.disposed ||
      !gpu ||
      !camera ||
      !currentModel ||
      !this.isLoadedSceneCurrent() ||
      this.sectionActive ||
      !this.facesPickable ||
      this.host.executing.peek()
    ) {
      return null
    }
    const { integerIdPicker: picker, renderer } = gpu
    const { width, height } = renderer.domElement.getBoundingClientRect()
    const size = renderer.getDrawingBufferSize(new Vector2())
    const scratch = new Vector2()
    const world = camera.matrixWorld.clone()
    const projection = camera.projectionMatrix.clone()
    return {
      width,
      height,
      bufferWidth: size.x,
      bufferHeight: size.y,
      backend: renderer.backend.constructor.name,
      buffer: picker.buffer,
      pick: (x: number, y: number, buffer = picker.buffer) =>
        picker.pick(
          { x, y, streamWidth: width, streamHeight: height, camera },
          buffer
        ),
      invalidate: () => picker.invalidate(),
      capture: () => picker.captureDebugBuffer(camera),
      container: this.container,
      signal: this.lifetime.signal,
      isCurrent: () => {
        const rect = renderer.domElement.getBoundingClientRect()
        return (
          !this.disposed &&
          this.gpu === gpu &&
          this.camera === camera &&
          rect.width === width &&
          rect.height === height &&
          renderer.getDrawingBufferSize(scratch).equals(size) &&
          camera.matrixWorld.equals(world) &&
          camera.projectionMatrix.equals(projection) &&
          this.executionVersion === executionVersion &&
          this.currentModel === currentModel &&
          !this.host.executing.peek() &&
          this.isLoadedSceneCurrent()
        )
      },
    }
  }

  /** Debug/E2E snapshot in CSS viewport pixels, using the same camera and picker as clicks. */
  async getProjectedEntities({
    kind: requestedKind,
    id: requestedId,
    visible: requestedVisibility,
    limit = Infinity,
  }: {
    kind?: ProjectedEntity['kind'] | 'face'
    id?: string
    visible?: boolean
    limit?: number
  } = {}) {
    const camera = this.camera
    const canvas = this.gpu?.renderer.domElement
    if (
      !camera ||
      !canvas ||
      !this.currentModel ||
      !this.isLoadedSceneCurrent() ||
      this.sectionActive ||
      !this.facesPickable ||
      this.host.executing.peek() ||
      limit <= 0
    )
      return []
    this.prepareDepth()
    const version = this.executionVersion
    const rect = canvas.getBoundingClientRect()
    this.currentModel.updateWorldMatrix(true, true)
    camera.updateMatrixWorld(true)
    const entities: ProjectedEntity[] = []
    for (const [id, meshes] of this.targetsByEntityId) {
      if (requestedId !== undefined && id !== requestedId) continue
      const { edgeUuid, isSketchRegion } = meshes[0].userData
      const kind =
        typeof edgeUuid === 'string'
          ? 'edge'
          : isSketchRegion === true
            ? 'sketchFace'
            : 'bodyFace'
      if (
        requestedKind !== undefined &&
        (requestedKind === 'face' ? kind === 'edge' : kind !== requestedKind)
      )
        continue
      const geometryKind = kind === 'edge' ? 'edge' : 'face'
      let projected: { x: number; y: number } | undefined
      let visible = false
      const tried = new Set<string>()
      search: for (const mesh of meshes) {
        mesh.updateWorldMatrix(true, false)
        for (const point of getEntityPoints(mesh.geometry, geometryKind)) {
          const screen = projectEntityPoint(
            point.applyMatrix4(mesh.matrixWorld),
            camera,
            rect
          )
          if (!screen) continue
          for (const pixel of nearbyViewportPixels(screen, rect)) {
            const key = `${pixel.x},${pixel.y}`
            if (tried.has(key)) continue
            tried.add(key)
            projected ??= pixel
            const result = await this.gpu?.integerIdPicker.pick({
              x: pixel.x - rect.left,
              y: pixel.y - rect.top,
              streamWidth: rect.width,
              streamHeight: rect.height,
              camera,
            })
            if (
              this.disposed ||
              version !== this.executionVersion ||
              result?.stale
            )
              return []
            if (result?.target && meshes.includes(result.target)) {
              projected = pixel
              visible = true
              break search
            }
          }
        }
      }
      if (requestedVisibility !== undefined && visible !== requestedVisibility)
        continue
      if (projected) entities.push({ id, kind, ...projected, visible })
      if (entities.length >= limit) break
    }
    return entities
  }

  /**
   * Draws a frame and lends out the canvas. It can only be read during the
   * call: WebGPU and WebGL canvases read back blank in a later task.
   *
   * With a size, the frame has that many pixels and shows at least what the
   * viewport shows. The viewport is drawn again before the browser paints.
   */
  readFrame<T>(read: (canvas: HTMLCanvasElement) => T, size?: FrameSize) {
    const { camera, gpu } = this
    if (!gpu || !camera) return undefined
    if (size) {
      widenCameraToAspect(camera, size.width / size.height)
      this.baseRenderDirty = true
      try {
        this.render(size)
        return read(gpu.renderer.domElement)
      } finally {
        // Copies the shared camera again, which also marks the base dirty.
        this.updateLocalCamera()
        this.render()
      }
    }
    this.render()
    return read(gpu.renderer.domElement)
  }

  captureNativeHandoffFade(viewport: HTMLElement) {
    if (
      this.disposed ||
      !this.implicitModel ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    )
      return
    try {
      return this.readFrame((canvas) =>
        captureViewportCrossfade(canvas, viewport)
      )
    } catch {
      // Optional presentation must never change whether a candidate is adopted.
      return undefined
    }
  }

  private previewDrawVersion = -1
  private measuringFrame?: object
  private measuringPreview?: object

  private cancelPendingFrame() {
    const timer = this.host.firstFrame
    if (timer && timer.peek()?.elapsedMs == null) timer.value = null
  }

  private measureFirstFrame() {
    const timer = this.host.firstFrame
    const run = timer?.peek()
    if (!timer || !run || run.elapsedMs != null || this.measuringFrame === run)
      return
    const field = this.host.implicitField?.peek()
    // The native engine can export partial geometry before KCL finishes.
    const full =
      run.mode === 'implicit'
        ? field?.kind === 'ready' && this.implicitModel?.token === field.token
        : this.nativeFinalModelVersion === this.executionVersion &&
          this.currentModel?.visible &&
          this.currentModel.children.length > 0
    if (full) {
      this.measuringFrame = run
    } else {
      if (
        run.mode !== 'brep' ||
        run.partialMs != null ||
        this.measuringPreview === run ||
        this.previewDrawVersion !== this.executionVersion ||
        !this.executionPreviewModel?.visible
      )
        return
      this.measuringPreview = run
    }
    // Match the demo benchmark. GPU completion alone can precede browser paint.
    const done =
      this.gpu?.device?.queue.onSubmittedWorkDone() ?? Promise.resolve()
    void done.then(
      () => {
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            const current = timer.peek()
            if (
              !this.disposed &&
              current &&
              current.started === run.started &&
              current.elapsedMs == null
            ) {
              const elapsed = performance.now() - run.started
              timer.value = full
                ? { ...current, elapsedMs: elapsed }
                : { ...current, partialMs: elapsed }
            }
          })
        )
      },
      () => {
        if (timer.peek() === run) timer.value = null
      }
    )
  }

  private scheduleRender() {
    if (this.disposed || !this.camera || this.animationFrameId !== -1) {
      return
    }

    this.animationFrameId = requestAnimationFrame(() => {
      this.animationFrameId = -1
      if (this.disposed || !this.camera) {
        return
      }

      const rendered = this.render()
      const model = this.implicitModel
      if (rendered) this.measureFirstFrame()
      if (rendered) model?.firstDraw.resolve(true)
      if (rendered && model && this.fieldSubmission?.token !== model.token) {
        const submittedAt = performance.now()
        this.fieldSubmission = {
          token: model.token,
          submittedAt,
        }
        performance.mark(`implicit-field-submit-${model.token}`, {
          startTime: submittedAt,
        })
        this.settle()
        this.requestImplicitSelection()
      }
      this.frameListeners.forEach((listener) => listener())
    })
  }

  private invalidateBaseRender() {
    this.baseRenderDirty = true
    this.depthDirty = true
    this.scheduleRender()
  }

  /**
   * What zoom to fit frames, as in the engine: the loaded model and the
   * visible planes. In the engine's world: Z up, in mm.
   */
  getFitBounds(): Box3 | undefined {
    const bounds = this.gpu?.planeRenderer.getVisibleBounds() ?? new Box3()
    if (this.implicitModel) {
      bounds.union(gltfToEngineBounds(this.modelBounds))
    }
    if (this.executionPreviewModel) {
      bounds.union(
        gltfToEngineBounds(new Box3().setFromObject(this.executionPreviewModel))
      )
    }
    if (this.currentModel && !this.executionPreviewModel) {
      bounds.union(
        gltfToEngineBounds(new Box3().setFromObject(this.currentModel))
      )
    }
    // Edges and sketch lines are only in the drawn model.
    if (this.drawnModel && !this.executionPreviewModel) {
      bounds.union(
        gltfToEngineBounds(new Box3().setFromObject(this.drawnModel))
      )
    }
    return bounds.isEmpty() ? undefined : bounds
  }

  /**
   * What center view on selection centers on, as in the engine: the selected
   * entities. In the engine's world: Z up, in mm.
   */
  getSelectionBounds(): Box3 | undefined {
    const bounds = new Box3()
    for (const target of this.getSelectedTargets()) {
      bounds.union(new Box3().setFromObject(target))
    }
    const annotationBounds = this.gpu?.mbdRenderer.getSelectionBounds(
      this.selectedEntityIds
    )
    if (annotationBounds) {
      bounds.union(annotationBounds)
    }
    return bounds.isEmpty() ? undefined : gltfToEngineBounds(bounds)
  }

  private capturePreviewFrame(): HTMLCanvasElement | undefined {
    if (
      !this.executionPreviewModel ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    )
      return
    const source = this.gpu?.renderer.domElement
    if (!source) return
    const canvas = document.createElement('canvas')
    canvas.width = source.width
    canvas.height = source.height
    const context = canvas.getContext('2d')
    if (!context) return
    try {
      this.render()
      context.drawImage(source, 0, 0)
      return canvas
    } catch (error) {
      console.warn('[Local renderer preview] Crossfade capture skipped', error)
      return
    }
  }

  private clearPreviewCrossfade() {
    const fade = this.previewCrossfade
    this.previewCrossfade = null
    if (fade) {
      fade.animation.onfinish = null
      fade.animation.cancel()
      fade.canvas.remove()
      fade.canvas.width = 0
      fade.canvas.height = 0
    }
  }

  private startPreviewCrossfade(canvas?: HTMLCanvasElement) {
    if (!canvas) return
    canvas.style.cssText =
      'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:1'
    canvas.setAttribute('aria-hidden', 'true')
    this.container.append(canvas)
    const animation = canvas.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: 150,
      easing: 'ease-in-out',
      fill: 'forwards',
    })
    const fade = { canvas, animation }
    this.previewCrossfade = fade
    animation.onfinish = () => {
      if (this.previewCrossfade === fade) this.clearPreviewCrossfade()
    }
  }

  private clearExecutionPreview() {
    this.clearPreviewCrossfade()
    this.nativePreviewNotice?.remove()
    this.nativePreviewNotice = null
    delete this.container.dataset.executionPreview
    if (this.executionPreviewModel) {
      this.gpu?.scene.remove(this.executionPreviewModel)
      disposeObject3D(this.executionPreviewModel)
      this.executionPreviewModel = null
    }
    if (!this.implicitPickingBlocked) {
      if (this.currentModel) this.currentModel.visible = true
      if (this.drawnModel) this.drawnModel.visible = true
    }
    this.gpu?.mbdRenderer.setVisible(!this.sectionActive)
    this.invalidateBaseRender()
  }

  private cancelDeferredPreview() {
    clearTimeout(this.executionPreviewTimer)
    this.executionPreviewTimer = undefined
    this.pendingExecutionPreview = null
  }

  private readonly endExecutionPreview = () => {
    this.executionPreviewEnded = true
    this.cancelDeferredPreview()
  }

  private deferExecutionPreview() {
    if (this.executionPreviewTimer !== undefined) return
    const version = this.executionVersion
    this.executionPreviewTimer = setTimeout(
      () => {
        this.executionPreviewTimer = undefined
        const pending = this.pendingExecutionPreview
        if (
          this.disposed ||
          version !== this.executionVersion ||
          !this.host.executing.peek()
        ) {
          this.pendingExecutionPreview = null
          return
        }
        if (pending) void this.captureExecutionPreview(pending)
      },
      Math.max(50, this.nextExecutionPreviewAt - performance.now())
    )
  }

  private readonly captureExecutionPreview = async (command: EngineCommand) => {
    if (this.isImplicit) return
    const commands =
      command.type === 'modeling_cmd_batch_req'
        ? command.requests.map((request) => request.cmd)
        : command.type === 'modeling_cmd_req'
          ? [command.cmd]
          : []
    if (
      this.executionPreviewEnded ||
      this.host.commands.executionIsStale ||
      this.previewExportUnsupported ||
      this.previewSizeLimitReached
    )
      return
    if (
      !commands.some((cmd) => {
        if (
          cmd.type === 'object_visible' &&
          (cmd.object_id === GRID_OBJECT_ID ||
            cmd.object_id === GRID_TEXT_OBJECT_ID)
        )
          return false
        return /^(extrude|twist_extrude|revolve|loft|sweep|boolean_|surface_blend|import_files|set_object_transform|object_visible|remove_scene_objects|solid3d_(fillet|cut|shell|join|multi_join)|entity_(delete_children|linear_pattern|circular_pattern|mirror|clone))/.test(
          cmd.type
        )
      })
    )
      return
    if (
      !this.gpu ||
      this.disposed ||
      !this.host.executing.peek() ||
      this.executionPreviewInFlight ||
      this.nativePreviewBusy ||
      this.nativePreviewUnavailable ||
      performance.now() < this.nextExecutionPreviewAt
    ) {
      if (
        !this.disposed &&
        this.host.executing.peek() &&
        !this.nativePreviewUnavailable
      ) {
        this.pendingExecutionPreview = command
        this.deferExecutionPreview()
      }
      return
    }

    this.cancelDeferredPreview()
    await this.requestNativePreview()
  }

  private canAcceptPreview(version: number) {
    return (
      !this.disposed &&
      !this.isImplicit &&
      version === this.executionVersion &&
      this.nativeFinalModelVersion !== version &&
      !this.host.commands.executionIsStale &&
      (this.host.executing.peek() ||
        this.failedPreviewVersion === version ||
        (this.modelLoad !== undefined && !this.isLoadedSceneCurrent()))
    )
  }

  private async requestNativePreview() {
    if (this.isImplicit) return
    const version = this.executionVersion
    const connectionId = this.host.commands.connection?.id
    const startedAt = performance.now()
    this.executionPreviewInFlight = true
    try {
      const id = uuidv4()
      const [response] = await this.host.commands.sendCommand(
        id,
        {
          command: {
            type: 'preview_export',
            compression: 'zstd',
            max_bytes: MAX_PREVIEW_BYTES,
            request_id: id,
          },
          range: [0, 0, 0],
          idToRangeMap: {},
        },
        true
      )
      if (
        !this.canAcceptPreview(version) ||
        connectionId !== this.host.commands.connection?.id ||
        !('resp' in response) ||
        response.resp.type !== 'export'
      )
        return
      const file = response.resp.data.files.find(isPreviewFile)
      if (!file) {
        this.nativePreviewUnavailable = true
        console.warn(
          '[Native B-rep preview] Engine did not return a preview 3DM.'
        )
        return
      }
      const snapshot = new Uint8Array(file.contents)
      this.submitNativePreview(snapshot, version, connectionId)
    } catch (error) {
      if (this.disposed || connectionId !== this.host.commands.connection?.id)
        return
      const hasError = (matches: (error: Record<string, unknown>) => boolean) =>
        isArray(error) &&
        error.some(
          (response) =>
            isRecord(response) &&
            isArray(response.errors) &&
            response.errors.some((e) => isRecord(e) && matches(e))
        )
      if (
        connectionId !== undefined &&
        hasError((e) => e.error_code === 'invalid_json')
      ) {
        this.unsupportedPreviewConnectionId = connectionId
        this.cancelDeferredPreview()
      } else if (this.canAcceptPreview(version)) {
        if (hasError((e) => e.error_code === 'preview_too_large')) {
          this.previewSizeLimitReached = true
          this.cancelDeferredPreview()
        } else if (
          hasError((e) => e.message === 'No visible solids to export')
        ) {
          this.nativePreviewFailures = 0
          // Keep a blank preview when replacing geometry so the old GLB
          // stays hidden until the final export arrives.
          if (this.executionPreviewModel) {
            this.showExecutionPreview(
              new Float32Array(),
              new Float32Array(),
              version
            )
          }
        } else {
          this.failNativePreview(error, version)
        }
      }
    } finally {
      if (version === this.executionVersion) {
        this.executionPreviewInFlight = false
        this.nextExecutionPreviewAt =
          performance.now() +
          Math.max(50, Math.min(500, performance.now() - startedAt))
      }
    }
  }

  private submitNativePreview(
    snapshot: Uint8Array<ArrayBuffer>,
    version: number,
    connectionId: string | undefined
  ) {
    try {
      this.nativePreviewWorker ??= new Worker(
        new URL('./nativeBrep/worker.ts', import.meta.url),
        { type: 'module' }
      )
    } catch (error) {
      this.failNativePreview(error, version)
      return
    }
    const revision = ++this.nativePreviewRevision
    const worker = this.nativePreviewWorker
    const ownsPreview = () => {
      if (worker !== this.nativePreviewWorker) return false
      if (connectionId === this.host.commands.connection?.id) return true
      this.stopNativePreviewWorker()
      return false
    }
    this.nativePreviewBusy = true
    worker.onmessage = (event: MessageEvent<TessellationResponse>) => {
      if (!ownsPreview()) return
      const result = event.data
      if (result.id !== this.nativePreviewRevision) return
      this.nativePreviewBusy = false
      clearTimeout(this.nativePreviewTimeout)
      if (!this.canAcceptPreview(version)) return
      if ('error' in result) {
        this.failNativePreview(result.error, version)
        return
      }
      this.nativePreviewFailures = 0
      this.showExecutionPreview(result.positions, result.normals, version)
    }
    worker.onerror = (event) => {
      if (!ownsPreview()) return
      this.failNativePreview(event.message, version)
    }
    clearTimeout(this.nativePreviewTimeout)
    this.nativePreviewTimeout = setTimeout(() => {
      if (ownsPreview())
        this.failNativePreview('Tessellation timed out', version)
    }, 30_000)
    try {
      worker.postMessage({ id: revision, snapshot, refinement: 0 }, [
        snapshot.buffer,
      ])
    } catch (error) {
      this.failNativePreview(error, version)
    }
  }

  private showExecutionPreview(
    positions: Float32Array,
    normals: Float32Array,
    version: number
  ) {
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(positions, 3))
    geometry.setAttribute('normal', new BufferAttribute(normals, 3))
    const model = new Mesh(
      geometry,
      new MeshStandardMaterial({ color: '#9da7b0', side: DoubleSide })
    )
    this.installExecutionPreview(model, version)
  }

  private installExecutionPreview(model: Object3D, version: number) {
    this.clearExecutionPreview()
    this.previewDrawVersion = version
    this.executionPreviewModel = model
    this.container.dataset.executionPreview = 'true'
    if (this.currentModel) this.currentModel.visible = false
    if (this.drawnModel) this.drawnModel.visible = false
    this.gpu?.mbdRenderer.setVisible(false)
    this.gpu?.scene.add(model)
    this.updateAmbientOcclusionScale(new Box3().setFromObject(model))
    this.frameCamera(true).catch(reportRejection)
    this.invalidateBaseRender()
    if (this.failedPreviewVersion === version) {
      this.settleFailedPreview()
    } else if (!this.host.executing.peek()) {
      this.showPreviewDuringFinalLoad()
    }
  }

  private stopNativePreviewWorker() {
    clearTimeout(this.nativePreviewTimeout)
    this.nativePreviewTimeout = undefined
    const worker = this.nativePreviewWorker
    this.nativePreviewWorker = null
    this.nativePreviewBusy = false
    if (worker) {
      worker.onmessage = null
      worker.onerror = null
      worker.terminate()
    }
  }

  private failNativePreview(error: unknown, version: number) {
    this.stopNativePreviewWorker()
    if (version !== this.executionVersion || this.disposed) return
    this.nativePreviewFailures += 1
    this.nativePreviewUnavailable = this.nativePreviewFailures >= 3
    console.warn('[Native B-rep preview] Snapshot skipped', error)
    if (this.failedPreviewVersion === version) this.settleFailedPreview()
  }

  private clearModel(preserveFieldFrame = false, retainField = false) {
    this.implicitSketchBrep = undefined
    if (this.selectionGlbToken) {
      this.selectionGlbToken = null
      this.selectionGlbTiming = null
      this.selectedEntityIds = []
      this.host.onImplicitSelectionChanged?.(null)
    }
    this.implicitRegions.clear()
    if (!retainField) this.clearImplicitField(preserveFieldFrame)
    this.clearExecutionPreview()
    const { gpu } = this
    this.modelBounds.makeEmpty()
    this.loadedSceneGeneration = null
    this.engineEntityReferences.clear()
    this.bodyFacesById.clear()
    gpu?.integerIdPicker.clearModel()
    gpu?.selectionHighlightRenderer.clearModel()
    gpu?.mbdRenderer.clear()
    if (this.currentModel) {
      gpu?.scene.remove(this.currentModel)
      if (this.drawnModel) {
        gpu?.scene.remove(this.drawnModel)
      }
      gpu?.edgeRenderer.removeFromParent()
      gpu?.sketchLineRenderer.removeFromParent()
      if (this.drawnFaces) {
        disposeDrawnFaces(this.drawnFaces)
      }
      disposeObject3D(this.currentModel)
      this.currentModel = null
      this.drawnModel = null
      this.drawnFaces = null
    }

    this.invalidateBaseRender()
  }

  private clearImplicitField(preserveFrame = false) {
    this.sectionControl?.hide()
    this.implicitNotice?.remove()
    this.implicitNotice = null
    if (!preserveFrame) this.fieldSubmission = null
    if (!this.implicitModel) return
    if (this.implicitSelectionAttempt?.stage === 'field-bodies') {
      this.implicitSelectionAttempt = null
      this.selectedEntityIds = []
      this.targetsByEntityId.clear()
      this.bodyFacesById.clear()
      this.gpu?.integerIdPicker.clearModel()
      this.gpu?.selectionHighlightRenderer.clearModel()
      this.host.onImplicitSelectionChanged?.(null)
    }
    if (!preserveFrame) this.host.sceneInfra.camControls.cancelZoomToFit()
    const { root, firstDraw, selectionSettled } = this.implicitModel
    firstDraw.resolve(false)
    selectionSettled.resolve()
    this.gpu?.scene.remove(root)
    disposeObject3D(root)
    this.implicitModel = null
    this.modelBounds.makeEmpty()
    this.invalidateBaseRender()
  }

  private showImplicitNotice(message: string) {
    this.cancelPendingFrame()
    const notice = document.createElement('div')
    notice.textContent = message
    notice.className =
      'pointer-events-none absolute bottom-3 left-3 rounded bg-2 px-2.5 py-1.5 text-xs text-1'
    notice.setAttribute('role', 'status')
    this.container.append(notice)
    this.implicitNotice = notice
    this.settle()
  }

  private clearBackgroundNativePreview(restorePicker = false) {
    this.backgroundNativeFade?.cancel()
    this.backgroundNativeFade = undefined
    this.backgroundNativeRequest?.abort()
    this.backgroundNativeRequest = null
    this.backgroundNativeNotice?.remove()
    this.backgroundNativeNotice = null
    const view = this.backgroundNativeView
    this.backgroundNativeView = null
    delete this.container.dataset.backgroundNativePreview
    if (!view) return
    view.scene.removeFromParent()
    disposeObject3D(view.scene)
    for (const [object, visible] of view.visibility) object.visible = visible
    if (this.disposed) return
    if (restorePicker && view.payload.isCurrent()) {
      this.rebuildSelectionTargets()
      this.host.onImplicitSelectionChanged?.(
        this.implicitSelectionToken ?? this.implicitBodySelectionToken
      )
      this.requestImplicitSelection()
    }
    this.invalidateBaseRender()
  }

  private beginBackgroundNativePreview(
    field: Extract<ImplicitFieldView, { kind: 'ready' }>
  ) {
    const load = this.host.loadBackgroundNativePreview
    if (!load || this.backgroundNativeRequest) return
    const controller = new AbortController()
    this.backgroundNativeRequest = controller
    this.container.dataset.backgroundNativePreview = 'running'
    return load(field.token, controller.signal).catch((error: unknown) => {
      if (!controller.signal.aborted && field === this.appliedImplicitField) {
        this.container.dataset.backgroundNativePreview = 'failed'
        this.showBackgroundNativeNotice(
          'Native validation failed · showing implicit preview',
          error instanceof Error ? error.message : String(error)
        )
      }
    })
  }

  private showBackgroundNativeNotice(text: string, details?: string) {
    this.backgroundNativeNotice?.remove()
    const notice = document.createElement('div')
    notice.className =
      'pointer-events-auto absolute bottom-3 left-3 z-40 rounded bg-2 px-2.5 py-1.5 text-xs text-1'
    notice.setAttribute('role', 'status')
    notice.textContent = text
    if (details) {
      const disclosure = document.createElement('details')
      const summary = document.createElement('summary')
      summary.textContent = 'Native error details'
      disclosure.append(summary, details)
      notice.append(disclosure)
    }
    const viewport = this.container.parentElement ?? this.container
    viewport.append(notice)
    this.backgroundNativeNotice = notice
    return notice
  }

  private async presentBackgroundNativePreview(
    field: Extract<ImplicitFieldView, { kind: 'ready' }>,
    pending: ReturnType<LocalRenderer['beginBackgroundNativePreview']>
  ) {
    const payload = await pending
    if (payload?.kind === 'editable') {
      if (field !== this.appliedImplicitField || this.disposed) return
      try {
        if (!(await payload.promote()) && field === this.appliedImplicitField)
          this.container.dataset.backgroundNativePreview = 'superseded'
      } catch (error) {
        if (field !== this.appliedImplicitField || this.disposed) return
        this.container.dataset.backgroundNativePreview = 'failed'
        this.showBackgroundNativeNotice(
          'Native preview failed · showing implicit preview',
          error instanceof Error ? error.message : String(error)
        )
      }
      return
    }
    const { gpu, implicitModel } = this
    const current = () =>
      !this.disposed &&
      this.gpu === gpu &&
      this.appliedImplicitField === field &&
      this.implicitModel === implicitModel &&
      !this.host.executing.peek() &&
      payload?.isCurrent() === true
    if (
      !payload ||
      !gpu ||
      implicitModel?.token !== field.token ||
      !current()
    ) {
      if (
        field === this.appliedImplicitField &&
        this.container.dataset.backgroundNativePreview === 'running'
      )
        this.container.dataset.backgroundNativePreview = 'superseded'
      return
    }
    try {
      const gltf = await this.parseModel(payload.glb)
      if (!current()) {
        disposeObject3D(gltf.scene)
        return
      }
      // Native IDs are owned by the detached execution. Only its visual model
      // can be shown until the editor can adopt that entire scene owner.
      this.backgroundNativeFade = this.captureNativeHandoffFade(
        this.container.parentElement ?? this.container
      )
      const visibility = new Map<Object3D, boolean>()
      for (const object of [
        implicitModel.root,
        this.currentModel,
        this.drawnModel,
      ]) {
        if (!object || visibility.has(object)) continue
        visibility.set(object, object.visible)
        object.visible = false
      }
      this.backgroundNativeView = { scene: gltf.scene, payload, visibility }
      gpu.scene.add(gltf.scene)
      gltf.scene.updateMatrixWorld(true)
      this.clearHover()
      this.selectedEntityIds = []
      this.targetsByEntityId.clear()
      this.rebuildSelectionTargets()
      this.host.onImplicitSelectionChanged?.(null)
      this.container.dataset.backgroundNativePreview = 'visible'
      const notice = this.showBackgroundNativeNotice(
        'Native preview · read-only'
      )
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'ml-2 underline'
      button.textContent = 'Show editable preview'
      button.addEventListener(
        'click',
        () => this.clearBackgroundNativePreview(true),
        { once: true }
      )
      notice.append(button)
      this.invalidateBaseRender()
      this.backgroundNativeFade?.play()
    } catch (error) {
      if (current()) {
        this.container.dataset.backgroundNativePreview = 'failed'
        this.showBackgroundNativeNotice(
          'Native preview failed · showing implicit preview',
          error instanceof Error ? error.message : String(error)
        )
      }
    }
  }

  private readonly applyImplicitField = (field: ImplicitFieldView | null) => {
    if (this.disposed || (!field && !this.appliedImplicitField)) return
    const entering = field !== null && this.appliedImplicitField === null
    if (field !== this.appliedImplicitField) this.clearBackgroundNativePreview()
    this.appliedImplicitField = field
    if (this.host.meshPass) this.host.meshPass.value = null
    if (
      field?.kind === 'pending' &&
      (this.selectionGlbToken || (this.sectionControl && this.implicitModel))
    ) {
      // Keep GPU resources until we know whether the interpreter reused this token.
      // Pending fields cannot be drawn or picked.
      if (this.currentModel) this.currentModel.visible = false
      if (this.drawnModel) this.drawnModel.visible = false
      this.syncSectionVisibility()
      this.selectedEntityIds = []
      this.clearHover()
      this.rebuildSelectionTargets()
      this.host.onImplicitSelectionChanged?.(null)
      this.invalidateBaseRender()
      return
    }
    if (
      field?.kind === 'ready' &&
      field.token === this.selectionGlbToken &&
      // A pending execution cancels any unfinished refinement jobs.
      this.implicitModel?.progressive !== 'building' &&
      this.isLoadedSceneCurrent()
    ) {
      if (this.currentModel) this.currentModel.visible = true
      if (this.drawnModel) this.drawnModel.visible = true
      this.syncSectionVisibility()
      this.rebuildSelectionTargets()
      this.host.onImplicitSelectionChanged?.(field.token)
      this.invalidateBaseRender()
      this.settle()
      return
    }
    if (entering || this.selectionGlbToken) {
      // Invalidate an in-flight GLB installation before leaving native mode.
      this.invalidateExecution()
      this.selectedEntityIds = []
      this.clearModel()
      this.gpu?.planeRenderer.updateOffsetPlanes(new Map())
      this.rebuildSelectionTargets()
    } else {
      this.clearImplicitField()
    }
    if (!field || field.kind === 'pending') return
    if (field.kind === 'failed') {
      this.showImplicitNotice('Model couldn’t be updated')
      return
    }
    if (!field.field) {
      this.cancelPendingFrame()
      this.rebuildSelectionTargets()
      if (!this.host.executing.peek())
        this.host.onImplicitSelectionChanged?.(field.token)
      this.invalidateBaseRender()
      this.settle()
      return
    }
    const { gpu } = this
    if (!gpu) return // initialize() installs the latest ready field.
    if (!gpu.device) {
      this.showImplicitNotice('Implicit display requires WebGPU')
      return
    }
    const root = meshFromPackedFieldScene(
      field.field,
      this.sectionControl?.plane
    )
    gpu.scene.add(root)
    root.updateMatrixWorld(true)
    this.modelBounds.setFromObject(root)
    this.implicitModel = {
      token: field.token,
      root,
      firstDraw: Promise.withResolvers<boolean>(),
      selectionSettled: Promise.withResolvers<void>(),
    }
    this.sectionControl?.show(
      this.modelBounds.min.y * 1000,
      this.modelBounds.max.y * 1000
    )
    this.syncSectionVisibility()
    this.updateAmbientOcclusionScale(this.modelBounds)
    if (this.cameraFraming.phase === 'initial-load') {
      this.frameCamera(false).catch(reportRejection)
    }
    this.invalidateBaseRender()
    this.requestImplicitSelection()
  }

  /**
   * Draws the model's faces in batches instead of one by one; see DrawnFaces.
   * Runs once a model has loaded, after the face depth bias, which gives some
   * faces other materials. The faces themselves are never drawn.
   */
  private mergeFaces() {
    const { currentModel, drawnModel, gpu } = this
    if (!currentModel || !drawnModel || this.drawnFaces) {
      return
    }
    // The faces are all the model draws: the engine exports only triangles.
    // Edges and sketch lines are built from its B-rep data, in drawnModel.
    const faces: Mesh[] = []
    currentModel.traverse((object) => {
      // Faces, but not regions, which are never drawn.
      if (object instanceof Mesh && !object.userData.isSketchRegion) {
        faces.push(object)
      }
    })
    let drawnFaces: DrawnFaces
    try {
      drawnFaces = buildDrawnFaces(faces)
    } catch (error) {
      // Such as running out of memory on a huge model. The faces are drawn
      // one by one instead, but can't be picked.
      reportRejection(error)
      gpu?.scene.add(currentModel)
      return
    }
    this.drawnFaces = drawnFaces
    // Keep the CAD face batches for ID picking. Only the progressive surface
    // and the GLB's edge and sketch overlays belong in the visible scene.
    if (this.implicitModel?.progressive) return
    for (const object of drawnFaces.objects) {
      drawnModel.add(object)
    }
  }

  private async initialize() {
    const { host } = this
    const { container } = this

    const hasNavigatorGpu = typeof navigator !== 'undefined' && !!navigator.gpu
    const adapter = hasNavigatorGpu
      ? await navigator.gpu.requestAdapter({
          powerPreference: 'high-performance',
        })
      : null

    // Without a WebGPU device, three.js renders the same scene through WebGL 2.
    const device = adapter
      ? await adapter
          .requestDevice({
            requiredLimits: {
              // TODO: Chunk geometry so large models work on
              // adapters with lower per-buffer limits.
              maxBufferSize: adapter.limits.maxBufferSize,
            },
          })
          .catch((error: unknown) => {
            reportRejection(error)
            return undefined
          })
      : undefined
    if (this.disposed) {
      device?.destroy()
      return
    }

    const renderer = new WebGPURenderer({
      antialias: true,
      alpha: false,
      // Match the engine; Three also selects floating-point depth attachments.
      reversedDepthBuffer: true,
      device,
    })
    // Covers both backends: a lost WebGPU device and a lost WebGL 2 context.
    // Keep three.js's default handler, which marks the renderer as lost.
    const defaultOnDeviceLost = renderer.onDeviceLost.bind(renderer)
    renderer.onDeviceLost = (info) => {
      defaultOnDeviceLost(info)
      this.handleDeviceLost(info)
    }
    await renderer.init()
    if (this.disposed) {
      await renderer.dispose()
      device?.destroy()
      return
    }
    renderer.toneMapping = NeutralToneMapping
    renderer.toneMappingExposure = 1
    renderer.setPixelRatio(window.devicePixelRatio)
    renderer.domElement.className =
      'absolute inset-0 h-full w-full pointer-events-none'
    container.appendChild(renderer.domElement)

    const scene = new Scene()
    scene.background = null
    // Updating the world matrices of every object in each frame is slow on large
    // models, and the model never moves. The model updates its matrices once when
    // it loads, and render() updates the planes, which scale with zoom.
    // Anything else added to this scene must update its own matrices.
    scene.matrixWorldAutoUpdate = !LOCAL_WEBGPU_FREEZE_SCENE_MATRICES
    const envMapLoader = new EnvMapLoader(renderer, device)
    const hdrEnvMapUrl = HDR_ENV_MAP_URL?.trim()
    if (hdrEnvMapUrl) {
      try {
        await envMapLoader.loadHdr(scene, hdrEnvMapUrl)
      } catch {
        await envMapLoader.loadDefault(scene)
      }
    } else {
      await envMapLoader.loadDefault(scene)
    }
    if (this.disposed) {
      envMapLoader.dispose()
      renderer.domElement.remove()
      await renderer.dispose()
      device?.destroy()
      return
    }

    const { shouldHighlightEdges } = this.settings
    const theme = this.viewportTheme
    // Keep reference planes separate from the GLB and its fit-to-model bounds.
    const planeRenderer = new PlaneRenderer(theme)
    planeRenderer.addTo(scene)
    const integerIdPicker = new IntegerIdPicker(renderer)
    // Outside the GLB's scene, so annotations don't affect picking or model bounds.
    const mbdRenderer = new MbdRenderer(theme)
    mbdRenderer.addTo(scene)
    this.gpu = {
      renderer,
      device: device ?? null,
      scene,
      envMapLoader,
      edgeRenderer: new EdgeRenderer(shouldHighlightEdges),
      sketchLineRenderer: new EdgeRenderer(
        true,
        getSketchLineColor(theme),
        LOCAL_WEBGPU_SKETCH_LINE_WIDTH_PX
      ),
      planeRenderer,
      integerIdPicker,
      selectionHighlightRenderer: new SelectionHighlightRenderer(
        renderer,
        this.backgroundColor
      ),
      mbdRenderer,
    }

    this.applyEdgeStyle()

    // updateLocalCamera() below matches this to the shared camera.
    this.camera = new PerspectiveCamera()
    this.disposers.push(
      host.sceneInfra.camControls.cameraChange.add(this.updateLocalCamera)
    )

    this.rebuildSelectionTargets()
    const removeSelectionHandler =
      host.commands.setLocalSelectionCommandHandler((command, context) => {
        if (this.disposed) return null
        if (
          command.type === 'modeling_cmd_req' &&
          (command.cmd.type === 'select_entity' ||
            command.cmd.type === 'select_add' ||
            command.cmd.type === 'select_remove' ||
            command.cmd.type === 'select_clear')
        ) {
          if (this.isImplicit) {
            if (
              (this.implicitSelectionToken ||
                this.implicitBodySelectionToken) &&
              !host.executing.peek()
            ) {
              const { cmd } = command
              if (cmd.type === 'select_clear') this.selectedEntityIds = []
              if (cmd.type === 'select_entity') {
                this.selectedEntityIds = cmd.entities.flatMap((entity) => {
                  if (entity.type === 'face') return [entity.face_id]
                  if (entity.type === 'solid3d') return [entity.solid3d_id]
                  if (entity.type === 'plane') return [entity.plane_id]
                  if (entity.type === 'region') return [entity.region_id]
                  if (entity.type === 'segment') return [entity.segment_id]
                  if (entity.type === 'edge') {
                    const key = entityReferenceKey(entity)
                    if (key) return [key]
                  }
                  return []
                })
              }
              this.updateSelection()
            }
            return Promise.resolve({})
          }
          this.syncSelectionFromEngine().catch(reportRejection)
          return null
        }
        return this.settings.pickingEnabled || this.isImplicit
          ? this.handleLocalSelectionCommand(command, context)
          : null
      })
    const inputCanvas = host.sceneInfra.camControls.domElement
    this.pointerOverCanvas = inputCanvas.matches(':hover')
    const onEnter = () => {
      this.pointerOverCanvas = true
    }
    const onLeave = () => {
      this.pointerOverCanvas = false
      this.clearHover()
    }
    inputCanvas.addEventListener('pointerenter', onEnter)
    inputCanvas.addEventListener('pointerleave', onLeave)
    this.disposers.push(() => {
      removeSelectionHandler()
      inputCanvas.removeEventListener('pointerenter', onEnter)
      inputCanvas.removeEventListener('pointerleave', onLeave)
    })

    this.updateLocalCamera()
    const resizeObserver = new ResizeObserver(this.updateLocalCamera)
    resizeObserver.observe(container)
    this.disposers.push(() => resizeObserver.disconnect())

    this.scheduleRender()

    this.container.style.opacity = '1'
    // Models load on ExecutionDone, which this renderer misses if the execution
    // finished before it was created or while initialize() waited for the GPU.
    // So load the current file's finished execution here, in case ExecutionDone
    // was missed. A file switch empties execState, so an execution from the
    // previous file doesn't count.
    if (this.isImplicit) {
      this.applyImplicitField(this.host.implicitField?.peek() ?? null)
    } else if (
      !host.executing.peek() &&
      host.currentSceneGeneration() !== null &&
      !host.hasErrors()
    ) {
      this.modelLoad = this.refreshModel().catch(reportRejection)
    } else if (!host.executing.peek()) {
      if (host.hasErrors()) {
        this.failedPreviewVersion = this.executionVersion
        this.settleFailedPreview()
      } else this.settle()
    }
  }

  private invalidateExecution() {
    // A new execution invalidates exports, GLB parses, picks and engine
    // queries still in flight.
    this.clearBackgroundNativePreview()
    this.cancelDeferredPreview()
    this.failedPreviewVersion = null
    this.nativeFinalExportFailed = false
    this.pickingSuspendedForPreview = false
    this.executionVersion += 1
    if (this.nativePreviewBusy) this.stopNativePreviewWorker()
    this.nativePreviewUnavailable = false
    this.previewSizeLimitReached = false
    this.nativePreviewFailures = 0
    this.executionPreviewInFlight = false
    this.executionPreviewEnded = false
    this.clearExecutionPreview()
    this.nextExecutionPreviewAt = performance.now() + 50
    this.modelLoad = undefined
    this.clearHover()
  }

  private readonly onFileChanged = () => {
    if (this.activeFilePath === this.host.filePath?.()) return
    this.clearBackgroundNativePreview()
    this.activeFilePath = this.host.filePath?.()
    this.previousSceneGeneration = this.host.currentSceneGeneration()
    this.host.sceneInfra.camControls.cancelZoomToFit()
    this.cameraFraming = { phase: 'initial-load', reset: 'host-policy' }
    this.fileOpenZoomRevision =
      this.host.sceneInfra.camControls.zoomInteractionRevision
    this.executionVersion += 1
    this.failedPreviewVersion = null
    this.modelLoad = undefined
    this.executionPreviewInFlight = false
    this.cancelDeferredPreview()
    this.stopNativePreviewWorker()
    this.gpu?.planeRenderer.updateOffsetPlanes(new Map())
    this.clearModel()
  }

  private readonly onFileRenamed = () => {
    this.activeFilePath = this.host.filePath?.()
  }

  private settleFailedPreview() {
    if (this.failedPreviewVersion !== this.executionVersion || this.disposed)
      return
    this.pickingSuspendedForPreview = true
    this.gpu?.integerIdPicker.clearModel()
    this.gpu?.selectionHighlightRenderer.clearModel()
    this.clearHover()
    this.showNativePreviewNotice('Model couldn’t be updated')
    this.nativePreviewNotice?.setAttribute('role', 'status')
    this.invalidateBaseRender()
    this.settle()
  }

  private readonly onExecutionDone = (event: Event) => {
    if (this.disposed || this.host.executing.peek()) return

    const { detail } = event as CustomEvent<SceneExecutionDoneDetail>
    this.cancelDeferredPreview()
    if (this.isImplicit) return

    // A parse failure can retain the generation of the previous build.
    const generation = this.host.currentSceneGeneration()
    const sceneChanged =
      generation !== null && generation !== this.previousSceneGeneration
    this.previousSceneGeneration = generation
    if (!detail.successful) {
      if (sceneChanged) {
        this.gpu?.planeRenderer.updateOffsetPlanes(this.host.artifacts())
        this.syncPlaneScale()
      }
      if (detail.isInterrupted) {
        this.failedPreviewVersion = null
        this.clearExecutionPreview()
        if (!this.isLoadedSceneCurrent()) this.clearModel()
        this.settle()
        return
      }
      this.failedPreviewVersion = this.executionVersion
      this.settleFailedPreview()
      if (sceneChanged) this.captureFailedPreview()
      return
    }

    // A cache hit leaves the engine scene as it was, so keep the loaded model.
    if (this.isLoadedSceneCurrent()) {
      this.cancelPendingFrame()
      if (this.nativePreviewBusy) this.stopNativePreviewWorker()
      if (this.executionPreviewModel) this.clearExecutionPreview()
      this.rebuildSelectionTargets()
      this.settle()
      return
    }

    // The engine serializes exports. Let any in-flight preview finish, and
    // enqueue the final GLB without requesting another 3DM.
    // Before initialization finishes, initialize() loads the completed scene.
    if (this.gpu) {
      this.modelLoad = this.refreshModel().catch(reportRejection)
    }
  }

  private showPreviewDuringFinalLoad() {
    this.loadedSceneGeneration = null
    this.pickingSuspendedForPreview = true
    this.showNativePreviewNotice(
      this.nativeFinalExportFailed
        ? 'Preview only · final model unavailable'
        : 'Preview · updating model…'
    )
  }

  private showNativePreviewNotice(text: string) {
    const notice = document.createElement('div')
    notice.textContent = text
    notice.style.bottom = 'calc(0.75rem + var(--modeling-footer-height, 0px))'
    notice.className =
      'pointer-events-none absolute left-3 rounded bg-2 px-2.5 py-1.5 text-xs text-1'
    this.nativePreviewNotice?.remove()
    this.nativePreviewNotice = notice
    this.container.append(notice)
  }

  private captureFailedPreview() {
    if (
      this.gpu &&
      !this.executionPreviewModel &&
      !this.executionPreviewInFlight &&
      !this.nativePreviewBusy &&
      !this.previewExportUnsupported &&
      !this.previewSizeLimitReached
    ) {
      void this.requestNativePreview().catch(reportRejection)
    }
  }

  /** The model load started by the latest completed execution, if any. */
  get modelLoadSettled() {
    return this.modelLoad
  }

  private async parseModel(bytes: Uint8Array<ArrayBufferLike>) {
    const gltf = (await this.gltfLoader.parseAsync(
      bytes.buffer instanceof ArrayBuffer &&
        bytes.byteLength === bytes.buffer.byteLength
        ? bytes.buffer
        : bytes.slice().buffer,
      ''
    )) as KITTYCAD_GLTF
    gltf.scene ??= new Group()
    fillEmptyBrepArrays(gltf)
    return gltf
  }

  /** Install the geometry used by both the ordinary local view and its picker. */
  private installModel(gltf: KITTYCAD_GLTF) {
    const facePlanes = assignFaceUuids(gltf)
    if (this.implicitSelectionToken)
      this.implicitSketchBrep =
        gltf.userData.gltfExtensions?.KITTYCAD_boundary_representation
    this.currentModel = gltf.scene
    const artifacts = this.host.artifacts()
    const regionMeshes = createRegionMeshes(gltf, artifacts)
    for (const mesh of regionMeshes) gltf.scene.add(mesh)
    if (this.implicitSelectionToken) {
      const visibleRegions = new Set(
        regionMeshes.map((mesh) => mesh.userData.faceUuid)
      )
      for (const {
        regionId,
        parentId,
        sketchId,
        queryPoint,
        resolvableIntersectionInfo: info,
      } of gltf.userData.KITTYCAD?.regions ?? []) {
        if (
          !regionId ||
          !visibleRegions.has(regionId) ||
          !queryPoint ||
          !Number.isFinite(queryPoint.x) ||
          !Number.isFinite(queryPoint.y)
        )
          continue
        const path = [parentId, sketchId].find((id) => {
          const artifact = id && artifacts.get(id)
          return artifact && artifact.type === 'path' && artifact.sketchBlockId
        })
        const intersection =
          info &&
          artifacts.get(info.segment)?.type === 'segment' &&
          artifacts.get(info.intersectionSegment)?.type === 'segment'
            ? {
                segment: info.segment,
                intersection_segment: info.intersectionSegment,
                intersection_index: info.intersectionIndex,
                intersection_count: info.intersectionCount,
                curve_clockwise: info.curveClockwise,
              }
            : undefined
        if (path || intersection)
          this.implicitRegions.set(regionId, {
            path,
            point: queryPoint,
            intersection,
          })
      }
    }
    // Before anything is drawn or picked, all at once: coplanar faces get
    // their own materials, which the batches are made by.
    try {
      applyFaceDepthBias(gltf.scene, facePlanes)
    } catch (error) {
      // Coplanar faces may flicker, but everything is still drawn.
      reportRejection(error)
    }
    const { gpu } = this
    const drawnModel = LOCAL_WEBGPU_BATCH_FACES ? new Group() : gltf.scene
    if (LOCAL_WEBGPU_BATCH_FACES) {
      drawnModel.name = 'drawn_model'
      this.drawnModel = drawnModel
    }
    gpu?.scene.add(drawnModel)

    gpu?.edgeRenderer.buildEdges(
      gltf,
      this.implicitSelectionToken
        ? getImplicitBodyEdges(gltf)
        : getBodyEdges(gltf)
    )
    gpu?.edgeRenderer.addTo(drawnModel)
    gpu?.sketchLineRenderer.buildEdges(gltf, getSketchSegmentEdges(gltf))
    gpu?.sketchLineRenderer.addTo(drawnModel)
    if (LOCAL_WEBGPU_BATCH_FACES) {
      // The batches are in world space, so the model needs its matrices.
      gltf.scene.updateMatrixWorld(true)
      this.mergeFaces()
    }
    if (LOCAL_WEBGPU_FREEZE_SCENE_MATRICES) {
      // The scene doesn't update matrices in each frame. The model never moves.
      drawnModel.updateMatrixWorld(true)
    }
    // When a new GLB is accepted: build the face lookup from the B-rep.
    gpu?.mbdRenderer.setGeometry(gltf)

    this.rebuildSelectionTargets()
    const bounds = new Box3().setFromObject(gltf.scene)
    // Edges and sketch lines are only in the drawn model.
    if (drawnModel !== gltf.scene) {
      bounds.union(new Box3().setFromObject(drawnModel))
    }
    if (this.implicitModel?.progressive) {
      bounds.setFromObject(this.implicitModel.root)
    }
    this.modelBounds.copy(bounds)
    this.updateAmbientOcclusionScale(bounds)
  }

  private requestImplicitSelection() {
    const model = this.implicitModel
    if (!model || this.backgroundNativeView) return
    const { token, firstDraw } = model
    const generation = this.host.sceneGeneration.peek()
    if (
      this.host.executing.peek() ||
      !this.host.loadImplicitSelection ||
      (this.implicitSelectionAttempt?.token === token &&
        this.implicitSelectionAttempt.version === this.executionVersion &&
        this.implicitSelectionAttempt.generation === generation &&
        this.implicitSelectionAttempt.stage !== 'superseded')
    )
      return
    void this.loadImplicitSelection(
      token,
      generation,
      firstDraw.promise,
      this.host.loadImplicitSelection
    )
  }

  private async loadImplicitSelection(
    token: string,
    generation: number | null,
    firstDraw: Promise<boolean>,
    load: NonNullable<LocalRendererHost['loadImplicitSelection']>
  ) {
    const field = this.host.implicitField?.peek()
    const version = this.executionVersion
    const selectionSettled = this.implicitModel?.selectionSettled
    const isCurrent = () =>
      !this.disposed &&
      !this.backgroundNativeView &&
      !this.host.executing.peek() &&
      version === this.executionVersion &&
      generation === this.host.sceneGeneration.peek() &&
      field === this.host.implicitField?.peek()
    if (field?.kind !== 'ready' || field.token !== token) return

    const loadStartedAt = performance.now()
    const attempt: NonNullable<LocalRenderer['implicitSelectionLoad']> = {
      token,
      version,
      generation,
      stage: 'requested',
    }
    this.implicitSelectionAttempt = attempt
    try {
      const result = await load(token)
      if (!isCurrent()) return
      if (!result) {
        attempt.stage = 'unavailable'
        return
      }
      const omitted =
        'unsupported' in result ? undefined : result.omittedBodyIds
      // A partial proxy must never replace the visible assembly. Only
      // progressive meshes can supply depth for the missing bodies.
      if (
        'unsupported' in result ||
        (omitted?.length && !this.implicitModel?.progressive)
      ) {
        if (!(await firstDraw) || !isCurrent()) return
        attempt.stage = 'field-bodies'
        if ('unsupported' in result && result.annularCaps)
          attempt.annularCaps = new Map(
            result.annularCaps.map((body) => [body.body_id, body])
          )
        this.rebuildSelectionTargets()
        this.host.onImplicitSelectionChanged?.(token)
        return
      }
      attempt.stage = 'received'
      const receivedAt = performance.now()
      // The server can prepare the picker while the viewport is waiting for a
      // frame. Decoding, parsing and installation wait for the initial field draw.
      if (!(await firstDraw) || !isCurrent()) return
      const parseStartedAt = performance.now()
      const bytes = result.decode()
      if (!bytes) {
        attempt.stage = 'failed'
        return
      }
      const gltf = await this.parseModel(bytes)
      if (!isCurrent()) {
        disposeObject3D(gltf.scene)
        return
      }
      attempt.stage = 'parsed'
      const parsedAt = performance.now()
      // Keep the field available for clipping in the opt-in viewport.
      this.clearModel(
        true,
        this.sectionControl !== undefined || !!this.implicitModel?.progressive
      )
      if (omitted?.length && this.implicitModel) {
        this.implicitModel.omittedBodyIds = new Set(omitted)
      }
      this.selectionGlbToken = token
      this.loadedSceneGeneration = generation
      this.installModel(gltf)
      this.syncSectionVisibility()
      if (!this.facesPickable) {
        attempt.stage = 'failed'
        const submission = this.fieldSubmission
        this.clearModel(true)
        this.applyImplicitField(field)
        this.fieldSubmission = submission
        return
      }
      this.pickingSuspendedForPreview = false
      this.selectionGlbTiming = {
        token,
        loadStartedAt,
        receivedAt,
        parseStartedAt,
        parsedAt,
        installedAt: performance.now(),
        buildMs: result.buildMs,
        bytes: bytes.byteLength,
      }
      attempt.stage = 'installed'
      this.host.onImplicitSelectionChanged?.(token)
      this.settle()
    } catch (error) {
      if (!isCurrent()) return
      attempt.stage = 'failed'
      if (this.selectionGlbToken === token) {
        const submission = this.fieldSubmission
        this.clearModel()
        this.applyImplicitField(field)
        this.fieldSubmission = submission
      }
      reportRejection(error)
    } finally {
      if (
        this.implicitSelectionAttempt === attempt &&
        !isCurrent() &&
        (attempt.stage === 'requested' || attempt.stage === 'received')
      ) {
        attempt.stage = 'superseded'
        this.requestImplicitSelection()
      } else if (this.implicitSelectionAttempt === attempt) {
        selectionSettled?.resolve()
      }
    }
  }

  private async refreshModel() {
    if (this.isImplicit) return
    const version = this.executionVersion

    // Read the signal instead of execState, because the signal updates
    // together with the artifact graph this load reads.
    const sceneGeneration = this.host.sceneGeneration.peek()

    const isCurrent = () =>
      !this.disposed &&
      !this.isImplicit &&
      version === this.executionVersion &&
      this.failedPreviewVersion !== version
    // Reference planes do not depend on a successful GLB export.
    this.gpu?.planeRenderer.updateOffsetPlanes(this.host.artifacts())
    this.syncPlaneScale()
    // An empty execution has no GLB to export, but must clear the old model.
    if (this.host.artifacts().size === 0) {
      this.cancelPendingFrame()
      if (this.nativePreviewBusy) this.stopNativePreviewWorker()
      this.clearModel()
      this.pickingSuspendedForPreview = false
      this.rebuildSelectionTargets()
      this.nativeFinalModelVersion = version
      const framed = await this.frameLoadedModel(sceneGeneration, isCurrent)
      if (isCurrent()) {
        this.settle(framed)
      }
      return
    }
    this.rebuildSelectionTargets()
    if (this.executionPreviewModel) this.showPreviewDuringFinalLoad()
    const initial = this.host.initialNativeModel
    try {
      const files = initial
        ? [{ name: 'initial.glb', contents: initial.bytes }]
        : await this.host.exportModel({
            type: 'gltf',
            storage: 'binary',
            presentation: 'compact',
            tessellation: { mode: 'visual' },
            // UUIDs link the exported geometry to the artifact graph.
            extras: ['geometry_uuids', 'sketches', 'regions'],
          })
      if (!isCurrent()) return

      const file = files?.find((file) => file.name.endsWith('.glb'))
      if (!file) {
        this.handleModelLoadError(
          new Error('Engine export returned no GLB file.')
        )
        return
      }

      const gltf = await this.parseModel(file.contents)
      if (!isCurrent()) {
        disposeObject3D(gltf.scene)
        return
      }
      if (this.nativePreviewBusy) this.stopNativePreviewWorker()
      const previewFrame = this.capturePreviewFrame()
      this.clearModel()
      this.installModel(gltf)
      const { gpu } = this
      this.startPreviewCrossfade(previewFrame)
      this.invalidateBaseRender()
      this.pickingSuspendedForPreview = false
      toast.dismiss(MODEL_LOAD_ERROR_TOAST_ID)
      this.nativeFinalModelVersion = version
      const framed = await this.frameLoadedModel(sceneGeneration, isCurrent)
      if (!isCurrent()) return
      const model = gltf.scene
      // Read the annotations, find their anchors in that lookup, lay them out
      // and build the meshes. Awaited so the project thumbnail includes them.
      await gpu?.mbdRenderer.update(
        this.host.artifacts(),
        this.host.defaultView()
      )
      // The annotations' label rectangles are pick targets. A cache hit since
      // this load started keeps the model, so check the model instead of the
      // execution.
      if (
        !this.disposed &&
        this.currentModel === model &&
        gpu?.mbdRenderer.getPickTargets().length
      ) {
        this.rebuildSelectionTargets()
        this.invalidateBaseRender()
      }
      // A newer execution settles its own load.
      if (isCurrent()) {
        this.settle(framed)
        if (initial) {
          this.host.initialNativeModel = undefined
          initial.settle(
            this.isNativeModelReady()
              ? true
              : new Error('Native handoff has no matching picker targets')
          )
        }
      }
    } catch (error) {
      if (isCurrent()) {
        if (initial)
          initial.settle(
            error instanceof Error ? error : new Error(String(error))
          )
        else this.handleModelLoadError(error)
      }
    }
  }

  private handleModelLoadError(error: unknown) {
    this.cancelPendingFrame()
    this.nativeFinalExportFailed = true
    if (this.executionPreviewModel) {
      this.showPreviewDuringFinalLoad()
      this.gpu?.integerIdPicker.clearModel()
      this.gpu?.selectionHighlightRenderer.clearModel()
      this.invalidateBaseRender()
    } else {
      this.clearModel()
    }
    this.rebuildSelectionTargets()
    console.error('[LocalRenderer] GLB model load failed', error)
    reportRejection(error)
    toast.error('Failed to load the model for display.', {
      id: MODEL_LOAD_ERROR_TOAST_ID,
    })
    this.settle()
  }

  // Frames the camera and marks the scene as loaded. Returns whether the
  // camera was framed, which the caller reports once the model is ready.
  private async frameLoadedModel(
    sceneGeneration: number | null,
    isCurrent: () => boolean
  ) {
    let framed = true
    try {
      await this.frameCamera(false)
    } catch (error) {
      reportRejection(error)
      framed = false
    }
    if (isCurrent()) {
      this.loadedSceneGeneration = sceneGeneration
    }
    return framed
  }

  /**
   * The reset after an execution, once its model is on screen. A failed
   * execution loads no model, so its reset waits for the next one.
   */
  resetCameraAfterModelLoad({ respectManualInteraction = false } = {}) {
    if (this.isLoadedSceneCurrent()) {
      if (!respectManualInteraction || !this.hasManualCameraAdjustment) {
        this.resetCamera().catch(reportRejection)
      }
    } else if (
      !respectManualInteraction ||
      this.cameraFraming.reset !== 'requested'
    ) {
      this.cameraFraming = {
        ...this.cameraFraming,
        reset: respectManualInteraction ? 'automatic' : 'requested',
      }
    }
  }

  private get hasManualCameraAdjustment() {
    return (
      this.host.sceneInfra.camControls.zoomInteractionRevision !==
      this.fileOpenZoomRevision
    )
  }

  private async frameCamera(preview: boolean) {
    const { phase, reset } = this.cameraFraming
    const controls = this.host.sceneInfra.camControls
    if (
      !preview &&
      phase === 'initial-load' &&
      !this.currentModel &&
      !this.implicitModel
    ) {
      if (reset === 'requested') {
        this.cameraFraming = { phase, reset: 'host-policy' }
        await this.resetCamera()
      }
      return
    }
    const manual = this.hasManualCameraAdjustment
    if (preview && phase === 'initial-load' && manual) return

    const initial =
      phase === 'initial-load' &&
      (this.host.claimInitialCameraFrame?.() ?? true)
    const firstModelOffScreen =
      !preview &&
      initial &&
      manual &&
      !this.modelBounds.isEmpty() &&
      !controls.isBoxInView(gltfToEngineBounds(this.modelBounds))
    const autoFit = (initial || phase === 'preview') && !manual
    const hasResetRequest = reset === 'requested' || reset === 'automatic'

    this.cameraFraming = {
      phase: preview && autoFit ? 'preview' : 'subsequent-loads',
      reset: preview && hasResetRequest ? reset : 'preserve',
    }
    if (
      !preview &&
      (reset === 'requested' || (!manual && (reset === 'automatic' || initial)))
    ) {
      const framingCamera = initial ? this.host.framingCamera : undefined
      if (framingCamera) framingCamera.value = true
      try {
        await this.resetCamera()
      } finally {
        if (framingCamera) framingCamera.value = false
      }
      return
    }
    if (!preview) controls.cancelZoomToFit()
    if (!autoFit && !firstModelOffScreen) return
    const framingCamera = this.host.framingCamera
    return controls.zoomToFit({
      padding: 0.1,
      duration: phase === 'preview' ? 100 : 0,
      minScaleChange: phase === 'preview' ? 0.5 : 0,
      onFitFrame: framingCamera
        ? (notify) => {
            framingCamera.value = true
            try {
              notify()
            } finally {
              framingCamera.value = false
            }
          }
        : undefined,
    })
  }

  private resetCamera() {
    this.host.sceneInfra.camControls.cancelZoomToFit()
    return resetCameraPosition({
      sceneInfra: this.host.sceneInfra,
      settingsActor: this.host.settingsActor,
    })
  }
}

// The glTF materials are single-sided, but the engine draws the backs of faces
// in the backface color, which shows on open surfaces.
// This makes GLTFLoader build double-sided materials. It also gives them the
// rendering style.
function modelMaterialPlugin(
  backfaceColor: Node<'color'>,
  style: ModelStyle
): GLTFLoaderPlugin {
  return {
    name: 'zoo_model_material',
    getMaterialType: () => ModelMaterial,
    extendMaterialParams: (_materialIndex, params) => {
      params.side = DoubleSide
      params.backfaceColor = backfaceColor
      params.style = style
      return null
    },
  }
}

// The engine exports a material for each solid, even if they are all the same.
// This makes GLTFLoader create only one material for each distinct definition.
function sharedMaterialsPlugin(parser: GLTFParser): GLTFLoaderPlugin {
  const firstIndexByDefinition = new Map<string, number>()
  return {
    name: 'zoo_shared_materials',
    loadMaterial: (materialIndex) => {
      const definition = JSON.stringify(parser.json.materials[materialIndex])
      const firstIndex = firstIndexByDefinition.get(definition) ?? materialIndex
      firstIndexByDefinition.set(definition, firstIndex)
      // Returning null makes GLTFLoader load the material as usual.
      return firstIndex === materialIndex
        ? null
        : parser.getDependency('material', firstIndex)
    },
  }
}

/** The rendering style of model materials, shared by all of them. */
type ModelStyle = {
  /** The current style, read when a material's shader is built. */
  current: () => ViewportRendering
  /** Turns a material's lit color into the given style's color. */
  output: (style: ViewportRendering, lit: Node<'vec4'>) => Node<'vec4'>
}

type ModelMaterialParameters = MeshStandardNodeMaterialParameters & {
  backfaceColor?: Node<'color'> | null
  style?: ModelStyle | null
}

class ModelMaterial extends MeshStandardNodeMaterial {
  // If any property of a material holds a node, such as colorNode, three.js
  // updates all its meshes in every frame, even if they haven't changed. That is
  // slow on models with thousands of faces. Its check loops over the material's
  // properties with for...in, which skips # fields but not TypeScript "private"
  // ones, so the backface color node uses # instead of private. For the same
  // reason the style is applied in setupOutput() rather than set as outputNode:
  // three.js checks the material's properties while the shader is built.
  #backfaceColor: Node<'color'> | null
  #style: ModelStyle | null

  constructor({
    backfaceColor = null,
    style = null,
    ...parameters
  }: ModelMaterialParameters = {}) {
    super(parameters)
    this.#backfaceColor = backfaceColor
    this.#style = style
  }

  // Part of the shader cache key, so it has to differ from the base class.
  static get type() {
    return 'ModelMaterial'
  }

  // Each style is compiled into its own shader, so the default style's shader
  // has none of the others' work. three.js reads this key again only after
  // needsUpdate, which rebuildModelShaders() sets when the style changes.
  customProgramCacheKey() {
    return `${super.customProgramCacheKey()}:${this.#style?.current() ?? ''}`
  }

  copy(source: this) {
    super.copy(source)
    this.#backfaceColor = source.#backfaceColor
    this.#style = source.#style
    return this
  }

  setupOutput(builder: NodeBuilder, outputNode: Node<'vec4'>) {
    const style = this.#style
    return super.setupOutput(
      builder,
      style ? style.output(style.current(), outputNode) : outputNode
    )
  }

  setupDiffuseColor(builder: NodeBuilder) {
    super.setupDiffuseColor(builder)
    if (this.#backfaceColor) {
      diffuseColor.rgb.assign(
        select(frontFacing, diffuseColor.rgb, this.#backfaceColor)
      )
    }
  }
}

/** Rounds up to 1, 2 or 5 times a power of ten, like ruler markings. */
function niceStep(value: number) {
  const magnitude = 10 ** Math.floor(Math.log10(value))
  const fraction = value / magnitude
  return (
    (fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10) * magnitude
  )
}

function disposeObject3D(root: Object3D) {
  // GLTFLoader can share these resources between multiple nodes.
  const geometries = new Set<BufferGeometry>()
  const materials = new Set<Material>()
  const textures = new Set<Texture>()
  root.traverse((object) => {
    if ('geometry' in object && object.geometry instanceof BufferGeometry) {
      geometries.add(object.geometry)
    }

    if (!('material' in object)) return
    const objectMaterials = (
      isArray(object.material) ? object.material : [object.material]
    ).filter((material): material is Material => material instanceof Material)
    for (const material of objectMaterials) {
      materials.add(material)
      for (const value of Object.values(material)) {
        if (value instanceof Texture) textures.add(value)
      }
    }
  })
  geometries.forEach((geometry) => geometry.dispose())
  textures.forEach((texture) => texture.dispose())
  materials.forEach((material) => material.dispose())
}

function convertEngineWorldVectorToGltfWorld(
  vector: Vector3,
  scale = 1
): Vector3 {
  return new Vector3(vector.x * scale, vector.z * scale, -vector.y * scale)
}

/** The engine omits empty B-rep arrays, e.g. solids in a sketch-only model. */
function fillEmptyBrepArrays(gltf: KITTYCAD_GLTF) {
  const extensions = gltf.userData.gltfExtensions
  const brep: Partial<KITTYCAD_GLTF_BREP> | undefined =
    extensions?.KITTYCAD_boundary_representation
  if (!extensions || !brep) return
  extensions.KITTYCAD_boundary_representation = {
    solids: [],
    shells: [],
    faces: [],
    loops: [],
    edges: [],
    vertices: [],
    surfaces: [],
    curves3D: [],
    ...brep,
  }
}

// Label rectangles carry their annotation's ID.
function annotationIdOf(target: Mesh | null) {
  const id = target?.userData.annotationId
  return typeof id === 'string' ? id : undefined
}

/** Attach B-rep face IDs to the corresponding glTF primitive meshes. */
export function assignFaceUuids(gltf: KITTYCAD_GLTF) {
  const planes = new Map<Mesh, Plane>()
  const brep = gltf.userData.gltfExtensions?.KITTYCAD_boundary_representation
  if (!brep) {
    console.warn(
      '[LocalRenderer] The model has no B-rep data, so its faces and edges cannot be selected.'
    )
    return planes
  }

  const bodyIdsByMesh = new Map(
    (brep.solids ?? []).map((solid) => [
      solid.mesh,
      solid.extras?.KITTYCAD?.uuid,
    ])
  )
  gltf.scene.traverse((object) => {
    if (!(object instanceof Mesh)) return
    const association: (GLTFReference & { primitives?: number }) | undefined =
      gltf.parser.associations.get(object)
    const meshIndex = association?.meshes
    const primitiveIndex = association?.primitives
    if (meshIndex === undefined || primitiveIndex === undefined) return

    // Each solid has its own glTF mesh, so this groups the faces by body.
    object.userData.bodyMeshIndex = meshIndex
    object.userData.selectionBodyUuid = bodyIdsByMesh.get(meshIndex)
    // Faces without triangles have no primitive, so primitives can't be matched to faces by order.
    const faceIndex: number | null | undefined =
      gltf.parser.json.meshes?.[meshIndex]?.primitives?.[primitiveIndex]?.extras
        ?.KITTYCAD?.faceIndex
    const face =
      typeof faceIndex === 'number' ? brep.faces[faceIndex] : undefined
    const uuid = face?.extras?.KITTYCAD?.uuid
    if (uuid) object.userData.faceUuid = uuid
    const plane = exportedFacePlane(
      face ? brep.surfaces[face.surface[0]] : undefined
    )
    if (plane) planes.set(object, plane)
  })
  return planes
}
