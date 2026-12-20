// Vite-only fixture host. Exercise the same renderer and preview lifetime as local KCL.
import { signal } from '@preact/signals-core'
import { OrthographicCamera, PerspectiveCamera, Vector3 } from 'three'
import { LocalRenderer } from '@src/clientSideScene/localRenderer/LocalRenderer'
import { Themes } from '@src/lib/theme'
import { meshFromPackedFieldScene, packFieldScene } from './field'
if (!import.meta.env.DEV) {
  throw Error('Development only')
}
const q = new URLSearchParams(location.search)
const container = document.querySelector('#viewport')
const events = new EventTarget()
const noop = () => {}
const controls = {
  camera: new OrthographicCamera(),
  target: new Vector3(),
  zoomInteractionRevision: 0,
  cancelZoomToFit: noop,
  domElement: container,
  cameraChange: { add: () => noop },
}
const host = {
  executionEvents: events,
  executing: signal(true),
  sceneGeneration: signal(null),
  currentSceneGeneration: () => null,
  selectionFilter: signal([]),
  commands: { setLocalSelectionCommandHandler: () => noop },
  sceneInfra: {
    baseUnitMultiplier: 1,
    baseUnitChange: { add: () => noop },
    camControls: controls,
  },
  artifacts: () => new Map(),
  defaultPlanes: () => ({}),
  claimInitialCameraFrame: () => false,
  hasErrors: () => false,
}
const view = new LocalRenderer(container, host, {
  theme: Themes.Light,
  enableSSAO: false,
  viewportRendering: 'default',
  shouldHighlightEdges: false,
  fixedSizeGrid: true,
  backfaceColor: '#00D5FF',
  onModelLoadSettled: noop,
  onRendererFailed: console.error,
})
const frame = () => new Promise((resolve) => requestAnimationFrame(resolve))
while (!view.gpu) {
  if (view.initializationFailed) {
    throw Error('Renderer initialization failed')
  }
  await frame()
}
view.setDefaultPlaneVisibility({ xy: false, xz: false, yz: false })
if (!view.gpu.device) {
  throw Error('WebGPU required for the field preview')
}
const bytes = async (path) => {
  if (!/^[a-z0-9-]+[.](3dm|json)$/.test(path)) {
    throw Error('Invalid fixture path')
  }
  const response = await fetch(`/target/implicit-fixtures/${path}`)
  if (!response.ok) {
    throw Error(`Missing fixture ${path}`)
  }
  return new Uint8Array(await response.arrayBuffer())
}
let generation = 0
const show = async (name, mode) => {
  const revision = ++generation
  const version = view.executionVersion
  const data = mode === 'native' ? null : await bytes(`${name}.json`)
  const native = mode === 'native' ? await bytes(`${name}.3dm`) : null
  if (revision !== generation || !view.canAcceptPreview(version)) {
    throw Error('Superseded preview')
  }
  await setCamera(name)
  if (revision !== generation || !view.canAcceptPreview(version)) {
    throw Error('Superseded preview')
  }
  return present(name, native, data)
}
async function setCamera(name) {
  const corner = name?.startsWith('r4')
  const trace = name?.startsWith('r2')
  const skew = name?.startsWith('skew')
  const bore = name?.startsWith('rolling-')
  const stopped = name === 'stopped'
  const turn = new Map([
    ['cone', [4, 7]],
    ['impeller-cold', [5, 97]],
    ['impeller-edit', [5, 97]],
    ['engine-valve', [40, 49]],
    ['golf-tee', [35, 40]],
    ['bike-hub-washer', [2.75, 18]],
  ]).get(name)
  const detail = q.has('detail')
  let h = turn?.[1] ?? 43
  let direction =
    turn && name !== 'bike-hub-washer' ? [0.45, -1, 0.42] : [0.45, -1, 1.65]
  controls.target.set(0, 0, turn?.[0] ?? (name === 'angled' ? 0 : 6))
  if (corner) {
    controls.target.set(...(detail ? [6, 6, 16] : [0, 0, 10]))
    h = detail ? 8 : 19
    direction = [1, 1.25, 0.95]
  } else if (trace) {
    controls.target.set(...(detail ? [0, 2, 14] : [0, 0, 0]))
    h = detail ? 9 : name === 'r2-intersect' ? 18 : 33
    direction = [0.5, -1, 0.54]
  } else if (stopped) {
    controls.target.set(...(detail ? [13, 13, 8] : [30, 20, 17.5]))
    h = detail ? 11 : 45
    direction = [1, 1.6, 1.15]
  } else if (skew) {
    controls.target.set(...(detail ? [13, 2, 22] : [0, 1, 0]))
    h = detail ? 18 : 62
    direction = detail ? [1, -0.45, 0.24] : [0.48, -1, 0.35]
  } else if (bore) {
    controls.target.set(2, name === 'rolling-stop' ? -4 : 0, 2)
    h = detail ? 13 : 40
    direction = [0.45, 1, 0.95]
  }
  const w = (h * innerWidth) / innerHeight
  const camera = q.has('perspective')
    ? new PerspectiveCamera(36, innerWidth / innerHeight, 0.1, 10000)
    : new OrthographicCamera(-w, w, h, -h, 0.1, 10000)
  controls.camera = camera
  camera.up.set(0, 0, 1)
  camera.position
    .set(...(q.has('top') ? [0, -0.001, 1] : direction))
    .normalize()
    .multiplyScalar(turn && q.has('perspective') ? h * 3.5 : 145)
    .add(controls.target)
  view.updateLocalCamera()
  await frame()
  // Do not charge redraw of the prior camera/model to the incoming payload.
  await view.gpu.device.queue.onSubmittedWorkDone()
}
async function present(name, native, data, liveRevision, signal) {
  const start = performance.now()
  const old = view.executionPreviewModel
  const field = native ? null : JSON.parse(new TextDecoder().decode(data))
  if (field && liveRevision !== undefined && field.revision !== liveRevision) {
    throw Error('Wrong field revision')
  }
  const model = field && meshFromPackedFieldScene(packFieldScene(field))
  const prepareMs = performance.now() - start
  const submitted = new Promise((resolve, reject) => {
    const abort = () => {
      if (native) {
        view.stopNativePreviewWorker()
      }
      off()
      clearTimeout(timeout)
      reject(new DOMException('Preview superseded', 'AbortError'))
    }
    signal?.addEventListener('abort', abort, { once: true })
    const off = view.subscribeFrames(() => {
      if (!view.executionPreviewModel || view.executionPreviewModel === old) {
        return
      }
      off()
      clearTimeout(timeout)
      signal?.removeEventListener('abort', abort)
      resolve(performance.now() - start)
    })
    const timeout = setTimeout(() => {
      off()
      signal?.removeEventListener('abort', abort)
      if (native) {
        view.stopNativePreviewWorker()
      }
      reject(Error(`No preview for ${name}`))
    }, 15000)
  })
  if (native) {
    view.submitNativePreview(native, view.executionVersion, undefined)
  } else {
    view.installExecutionPreview(model, view.executionVersion)
  }
  const submittedMs = await submitted
  if (liveRevision !== undefined) {
    performance.mark(`preview-submit-${liveRevision}`)
  }
  let pending = true
  const completed = view.gpu.device.queue.onSubmittedWorkDone().finally(() => {
    pending = false
  })
  const tick = () => {
    if (pending) {
      requestAnimationFrame(tick)
    }
  }
  tick()
  await completed
  return { prepareMs, submittedMs, completeMs: performance.now() - start }
}
window.orbit = async () => {
  const dt = []
  const axis = new Vector3(0, 0, 1)
  for (let i = 0; i < 30; i++) {
    const start = performance.now()
    controls.camera.position
      .sub(controls.target)
      .applyAxisAngle(axis, Math.PI / 60)
      .add(controls.target)
    await new Promise((resolve) => {
      const off = view.subscribeFrames(() => {
        off()
        resolve()
      })
      view.updateLocalCamera()
    })
    await view.gpu.device.queue.onSubmittedWorkDone()
    dt.push(performance.now() - start)
  }
  return dt
}
window.show = show
if (q.has('live')) {
  const { mountLive } = await import('./live')
  view.pickingSuspendedForPreview = true
  await setCamera(q.get('case'))
  mountLive(present)
} else {
  window.first = await show(q.get('case') || 'angled', q.get('mode') || 'field')
}
window.ready = true
window.addEventListener('pagehide', () => view.dispose(), { once: true })
