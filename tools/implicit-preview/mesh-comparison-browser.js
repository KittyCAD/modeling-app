import {
  AmbientLight,
  Box3,
  BufferGeometry,
  Color,
  DirectionalLight,
  BufferAttribute,
  Group,
  Mesh,
  MeshStandardMaterial,
  WebGLRenderer,
  OrthographicCamera,
  Scene,
  Vector3,
} from 'three'
import { MeshStandardNodeMaterial, WebGPURenderer } from 'three/webgpu'
import {
  binding,
  dispatch,
  createExtractor,
  finishGeometry,
  analyticMesh,
} from './mesh-extractor.js'
import { MeshPool } from './mesh-pool.js'
import { applyFieldMeshMaterial } from '@src/clientSideScene/localRenderer/implicit/appearance'
import {
  packFieldScene,
  meshFromPackedFieldScene,
} from '@src/clientSideScene/localRenderer/implicit/field'

const dimensions = [480, 360]
const MAX_MESH_PASS_BYTES = 64 * 1024 * 1024
const elapsed = (start) => Math.round((performance.now() - start) * 10) / 10
function setupCanvas() {
  const canvas = document.createElement('canvas')
  ;[canvas.width, canvas.height] = dimensions
  document.body.style.margin = '0'
  document.body.append(canvas)
  return canvas
}

async function smoke(device) {
  const canvas = setupCanvas()
  const context = canvas.getContext('webgpu')
  const format = navigator.gpu.getPreferredCanvasFormat()
  context.configure({ device, format })
  const buffer = device.createBuffer({
    size: 24,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.VERTEX,
  })
  const module = device.createShaderModule({
    code: `
    @group(0) @binding(0) var<storage, read_write> vertices: array<vec2f>;
    @compute @workgroup_size(3) fn generate(@builtin(local_invocation_index) i: u32) {
      vertices[i] = array(vec2f(-0.8, -0.8), vec2f(0.8, -0.8), vec2f(0, 0.8))[i];
    }
    @vertex fn vertex(@location(0) p: vec2f) -> @builtin(position) vec4f {
      return vec4f(p, 0, 1);
    }
    @fragment fn fragment() -> @location(0) vec4f { return vec4f(0.1, 0.7, 0.2, 1); }
  `,
  })
  const compute = await device.createComputePipelineAsync({
    layout: 'auto',
    compute: { module, entryPoint: 'generate' },
  })
  const draw = await device.createRenderPipelineAsync({
    layout: 'auto',
    vertex: {
      module,
      entryPoint: 'vertex',
      buffers: [
        {
          arrayStride: 8,
          attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x2' }],
        },
      ],
    },
    fragment: { module, entryPoint: 'fragment', targets: [{ format }] },
  })
  const group = device.createBindGroup({
    layout: compute.getBindGroupLayout(0),
    entries: [binding(0, buffer)],
  })
  const encoder = device.createCommandEncoder()
  dispatch(encoder, compute, group, 1)
  const pass = encoder.beginRenderPass({
    colorAttachments: [
      {
        view: context.getCurrentTexture().createView(),
        clearValue: { r: 1, g: 1, b: 1, a: 1 },
        loadOp: 'clear',
        storeOp: 'store',
      },
    ],
  })
  pass.setPipeline(draw)
  pass.setVertexBuffer(0, buffer)
  pass.draw(3)
  pass.end()
  device.queue.submit([encoder.finish()])
  await device.queue.onSubmittedWorkDone()
}

// Each worker owns a WebGPU device. Bound concurrent readbacks and
// reuse pipelines across passes, repeated edits and file switches.
let pool
let idleTimer
let activeBatches = 0
const workerCount = Math.min(
  3,
  Math.max(1, (navigator.hardwareConcurrency || 4) - 1)
)

// Hide worker and shader initialization behind the current KCL execution.
// Warm-up is optional. A failed device is handled by the normal build path.
export function warmMeshWorkers() {
  if (pool || !navigator.gpu) return
  void runJobs(
    Array.from({ length: workerCount }, () => ({ warm: true }))
  ).catch(() => {})
}

async function runJobs(jobs, signal) {
  clearTimeout(idleTimer)
  pool ??= new MeshPool(
    workerCount,
    () =>
      new Worker(new URL('./mesh-body-worker.js', import.meta.url), {
        type: 'module',
      })
  )
  activeBatches++
  const batch = new AbortController()
  const cancel = () => batch.abort()
  signal?.addEventListener('abort', cancel)
  try {
    signal?.throwIfAborted()
    return await Promise.all(jobs.map((job) => pool.run(job, [], batch.signal)))
  } catch (error) {
    batch.abort()
    throw error
  } finally {
    signal?.removeEventListener('abort', cancel)
    if (--activeBatches === 0) {
      idleTimer = setTimeout(() => {
        pool.dispose()
        pool = undefined
      }, 30000)
    }
  }
}

function geometryFromBuffers({ position, normal, index }) {
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(position, 3))
  geometry.setAttribute('normal', new BufferAttribute(normal, 3))
  if (index) geometry.setIndex(new BufferAttribute(index, 1))
  return geometry
}

export async function buildMesh(
  device,
  packed,
  mode,
  resolution,
  webgl,
  {
    isCurrent = () => true,
    smooth = false,
    detailFor = () => resolution,
    parallel = false,
    createMaterial = () =>
      webgl ? new MeshStandardMaterial() : new MeshStandardNodeMaterial(),
    signal,
  } = {}
) {
  const sources = [
    ...new Set(packed.bodies.map((body) => body.prototype ?? body)),
  ]
  const geometryCache = new Map()
  const model = new Group()
  let uniqueTriangles = 0
  let drawnTriangles = 0
  let geometryBytes = 0
  let extractor
  const checkCurrent = () => {
    if (!isCurrent() || signal?.aborted)
      throw new DOMException('Preview superseded', 'AbortError')
  }
  const storeGeometry = (source, geometry) => {
    geometryCache.set(source, geometry)
    geometryBytes +=
      Object.values(geometry.attributes).reduce(
        (bytes, attribute) => bytes + attribute.array.byteLength,
        0
      ) + (geometry.index?.array.byteLength ?? 0)
    if (geometryBytes > MAX_MESH_PASS_BYTES)
      throw Error('Implicit mesh pass exceeds its geometry byte budget')
    uniqueTriangles +=
      (geometry.index?.count ?? geometry.attributes.position.count) / 3
  }
  try {
    checkCurrent()
    let useWorkers = parallel && mode === 'gpu'
    for (let start = 0; start < sources.length; start += workerCount) {
      checkCurrent()
      const batch = sources.slice(start, start + workerCount)
      let results
      if (useWorkers) {
        // Keep one readback per worker in flight and charge each batch
        // against the pass budget before starting the next batch.
        const jobs = batch.map((source) => {
          const { data, width, low, high } = source
          return {
            field: {
              data,
              width,
              low,
              high,
              tube: source.tube,
              turn: source.turn,
            },
            pass: resolution,
            resolution: detailFor(source),
            smooth,
          }
        })
        try {
          results = await runJobs(jobs, signal)
        } catch (error) {
          checkCurrent()
          // Some browsers expose WebGPU only on the window.
          console.warn(
            'Mesh workers unavailable, using the renderer device',
            error
          )
          useWorkers = false
        }
      }
      checkCurrent()
      if (!results) extractor ??= await createExtractor(device, mode)
      for (const [i, source] of batch.entries()) {
        checkCurrent()
        const geometry = results
          ? geometryFromBuffers(results[i])
          : ((parallel ? analyticMesh(source, resolution) : null) ??
            finishGeometry(
              await extractor.extract(source, detailFor(source), isCurrent),
              smooth
            ))
        storeGeometry(source, geometry)
      }
    }
    checkCurrent()
    for (const body of packed.bodies) {
      const geometry = geometryCache.get(body.prototype ?? body)
      const material = createMaterial()
      applyFieldMeshMaterial(material, body.material)
      const mesh = new Mesh(geometry, material)
      mesh.userData.implicitBodyId = body.body
      mesh.userData.implicitSurfaceMesh = true
      if (body.matrix) {
        mesh.matrixAutoUpdate = false
        mesh.matrix.copy(body.matrix)
      }
      model.add(mesh)
      drawnTriangles +=
        (geometry.index?.count ?? geometry.attributes.position.count) / 3
    }
    if (!drawnTriangles) throw Error('Mesh is empty')
  } catch (error) {
    for (const geometry of geometryCache.values()) geometry.dispose()
    for (const mesh of model.children) mesh.material.dispose()
    throw error
  } finally {
    extractor?.dispose()
  }
  return {
    model,
    uniqueFields: geometryCache.size,
    uniqueTriangles,
    drawnTriangles,
    geometryBytes,
  }
}

export async function run({ field, mode, resolution, webgl }) {
  const errors = []
  let device
  let adapterInfo
  if (!webgl) {
    const adapter = await navigator.gpu.requestAdapter()
    if (!adapter) throw Error('No WebGPU adapter')
    device = await adapter.requestDevice()
    device.lost.then(({ message }) => {
      window.meshComparisonDeviceLoss = message
    })
    device.addEventListener('uncapturederror', ({ error }) =>
      errors.push(error.message)
    )
    adapterInfo = {
      vendor: adapter.info.vendor,
      architecture: adapter.info.architecture,
      fallback: adapter.info.isFallbackAdapter,
    }
  }
  if (mode === 'smoke') {
    await smoke(device)
    return { adapterInfo, errors, dimensions }
  }

  const canvas = setupCanvas()
  const renderer = webgl
    ? new WebGLRenderer({ canvas })
    : new WebGPURenderer({ canvas, device, reversedDepthBuffer: true })
  if (!webgl) await renderer.init()
  const finishDraw = async () => {
    if (webgl) renderer.getContext().finish()
    else await device.queue.onSubmittedWorkDone()
  }
  renderer.setSize(...dimensions)
  const start = performance.now()
  const packed = packFieldScene(field)
  const proxies = meshFromPackedFieldScene(packed)
  const bounds = new Box3().setFromObject(proxies)
  const center = bounds.getCenter(new Vector3())
  const radius = bounds.getSize(new Vector3()).length() / 2
  const scene = new Scene()
  scene.background = new Color('#f4f5f7')
  scene.add(new AmbientLight(0xffffff, 1.8))
  const light = new DirectionalLight(0xffffff, 3.2)
  light.position.set(2, 3, 1)
  scene.add(light)
  const camera = new OrthographicCamera(
    (-radius * 4) / 3,
    (radius * 4) / 3,
    radius,
    -radius,
    radius / 100,
    radius * 10
  )
  const aim = (angle) => {
    camera.position
      .copy(center)
      .add(
        new Vector3(Math.cos(angle), 0.65, Math.sin(angle)).multiplyScalar(
          3 * radius
        )
      )
    camera.lookAt(center)
  }
  aim(0.8)
  const makeMesh = (detail) => buildMesh(device, packed, mode, detail, webgl)
  let current = mode === 'ray' ? { model: proxies } : await makeMesh(resolution)
  scene.add(current.model)
  const prepareMs = elapsed(start)
  renderer.render(scene, camera)
  await finishDraw()
  const firstGpuCompleteMs = elapsed(start)
  window.meshComparisonOrbit = async () => {
    const times = []
    for (const delta of [0.05, 0.1, 0.15]) {
      const frame = performance.now()
      aim(0.8 + delta)
      renderer.render(scene, camera)
      await finishDraw()
      times.push(elapsed(frame))
    }
    return times
  }
  if (mode === 'gpu') {
    window.meshComparisonRefine = async (detail) => {
      const started = performance.now()
      const refined = await makeMesh(detail)
      scene.remove(current.model)
      const oldGeometries = new Set()
      current.model.traverse((object) => {
        if (object.isMesh) {
          oldGeometries.add(object.geometry)
          object.material.dispose()
        }
      })
      for (const geometry of oldGeometries) geometry.dispose()
      current = refined
      scene.add(refined.model)
      aim(0.8)
      renderer.render(scene, camera)
      await finishDraw()
      return {
        resolution: detail,
        elapsedMs: elapsed(started),
        drawnTriangles: refined.drawnTriangles,
      }
    }
  }
  return {
    adapterInfo,
    errors,
    dimensions,
    prepareMs,
    firstGpuCompleteMs,
    bodies: packed.bodies.length,
    uniqueFields: current.uniqueFields,
    uniqueTriangles: current.uniqueTriangles,
    drawnTriangles: current.drawnTriangles,
  }
}
