import {
  AmbientLight,
  Box3,
  BufferGeometry,
  Color,
  DirectionalLight,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshStandardMaterial,
  WebGLRenderer,
  OrthographicCamera,
  Scene,
  Vector3,
} from 'three'
import { MeshStandardNodeMaterial, WebGPURenderer } from 'three/webgpu'
import { triTable } from 'three/addons/objects/MarchingCubes.js'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { applyFieldMaterial } from '@src/clientSideScene/localRenderer/implicit/appearance'
import {
  packFieldScene,
  meshFromPackedFieldScene,
} from '@src/clientSideScene/localRenderer/implicit/field'
import marcher from '@src/clientSideScene/localRenderer/implicit/march.wgsl?raw'
import extraction from './mesh-comparison.wgsl?raw'

const dimensions = [480, 360]
const elapsed = (start) => Math.round((performance.now() - start) * 10) / 10
const binding = (binding, buffer) => ({ binding, resource: { buffer } })

function dispatch(encoder, pipeline, group, ...size) {
  const pass = encoder.beginComputePass()
  pass.setPipeline(pipeline)
  pass.setBindGroup(0, group)
  pass.dispatchWorkgroups(...size)
  pass.end()
}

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

function gridFor(low, high, resolution) {
  const extent = high.map((x, i) => x - low[i])
  const pitch = Math.max(...extent) / resolution
  // A nearly planar body can be thinner than the longest-axis pitch.
  // Keep interior samples along that axis without densifying its wide faces.
  const minimumInteriorCells = 3
  const step = extent.map((span) =>
    Math.min(pitch, span / minimumInteriorCells)
  )
  const cells = extent.map((span, axis) => Math.ceil(span / step[axis]) + 2)
  const paddedLow = low.map((x, axis) => x - step[axis])
  return { low: paddedLow, step, cells }
}

function extractOnWorker(worker, input, transfer = []) {
  return new Promise((resolve, reject) => {
    worker.onmessage = ({ data }) => resolve(data)
    worker.onerror = reject
    worker.postMessage(input, transfer)
  })
}

async function createExtractor(device, mode) {
  const worker =
    mode === 'gpu'
      ? null
      : new Worker(new URL('./mesh-comparison-worker.js', import.meta.url), {
          type: 'module',
        })
  if (mode === 'cpu') {
    return {
      dispose: () => worker.terminate(),
      extract: (field, resolution) =>
        extractOnWorker(worker, {
          field,
          ...gridFor(field.low, field.high, resolution),
        }),
    }
  }
  const module = device.createShaderModule({
    code: marcher.slice(marcher.indexOf('\nfn field(')) + extraction,
  })
  const layout = device.createBindGroupLayout({
    entries: [
      {
        binding: 0,
        visibility: GPUShaderStage.COMPUTE,
        buffer: { type: 'uniform' },
      },
      {
        binding: 1,
        visibility: GPUShaderStage.COMPUTE,
        texture: { sampleType: 'unfilterable-float' },
      },
      {
        binding: 2,
        visibility: GPUShaderStage.COMPUTE,
        buffer: { type: 'storage' },
      },
    ],
  })
  const sample = await device.createComputePipelineAsync({
    layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
    compute: { module, entryPoint: 'sample' },
  })
  const gpu = mode === 'gpu'
  const polygonize = gpu
    ? await device.createComputePipelineAsync({
        layout: 'auto',
        compute: { module, entryPoint: 'polygonize' },
      })
    : null
  const table = gpu
    ? device.createBuffer({
        size: triTable.byteLength,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      })
    : null
  if (table) device.queue.writeBuffer(table, 0, triTable)

  return {
    dispose() {
      worker?.terminate()
      table?.destroy()
    },
    async extract(field, resolution, isCurrent) {
      const grid = gridFor(field.low, field.high, resolution)
      if (!gpu || resolution <= 64) return this.extractSlab(field, grid)
      // Bound the worst-case triangle buffer while leaving all tiles on one lattice.
      const [nx, ny, nz] = grid.cells
      const maxBytes = Math.min(
        32 * 1024 * 1024,
        device.limits.maxStorageBufferBindingSize
      )
      const depth = Math.max(1, Math.floor(maxBytes / (nx * ny * 15 * 16)))
      const chunks = []
      let length = 0
      for (let z = 0; z < nz; z += depth) {
        if (!isCurrent())
          throw new DOMException('Preview superseded', 'AbortError')
        const tile = await this.extractSlab(field, {
          ...grid,
          cells: [nx, ny, Math.min(depth, nz - z)],
          startZ: z,
        })
        chunks.push(tile)
        length += tile.length
      }
      const positions = new Float32Array(length)
      let offset = 0
      for (const chunk of chunks) {
        positions.set(chunk, offset)
        offset += chunk.length
      }
      return positions
    },
    async extractSlab(
      { data, width },
      { low: paddedLow, step, cells, startZ = 0 }
    ) {
      const sampleBytes = cells.reduce((product, n) => product * (n + 1), 4)
      const vertexBytes = cells.reduce((product, n) => product * n, 15 * 16)
      const storage = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC
      const buffers = []
      const allocate = (size, usage) => {
        const buffer = device.createBuffer({ size, usage })
        buffers.push(buffer)
        return buffer
      }
      const uniform = allocate(
        48,
        GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
      )
      const values = allocate(sampleBytes, storage)
      const readback = allocate(
        gpu ? vertexBytes + 4 : sampleBytes,
        GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST
      )
      const textureSize = [width, data.length / (4 * width)]
      const texture = device.createTexture({
        size: textureSize,
        format: 'rgba32float',
        usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING,
      })
      try {
        const grid = new ArrayBuffer(48)
        new Float32Array(grid, 0, 4).set(paddedLow)
        new Float32Array(grid, 16, 4).set(step)
        new Uint32Array(grid, 32, 4).set([...cells, startZ])
        device.queue.writeBuffer(uniform, 0, grid)
        device.queue.writeTexture(
          { texture },
          data,
          { bytesPerRow: width * 16 },
          textureSize
        )
        const encoder = device.createCommandEncoder()
        const group = device.createBindGroup({
          layout,
          entries: [
            binding(0, uniform),
            { binding: 1, resource: texture.createView() },
            binding(2, values),
          ],
        })
        dispatch(
          encoder,
          sample,
          group,
          ...cells.map((n) => Math.ceil((n + 1) / 4))
        )
        if (polygonize) {
          const vertices = allocate(vertexBytes, storage)
          const count = allocate(4, storage)
          const polygonGroup = device.createBindGroup({
            layout: polygonize.getBindGroupLayout(0),
            entries: [
              binding(0, uniform),
              binding(2, values),
              binding(3, table),
              binding(4, vertices),
              binding(5, count),
            ],
          })
          dispatch(
            encoder,
            polygonize,
            polygonGroup,
            ...cells.map((n) => Math.ceil(n / 4))
          )
          encoder.copyBufferToBuffer(count, 0, readback, 0, 4)
          encoder.copyBufferToBuffer(vertices, 0, readback, 4, vertexBytes)
        } else {
          encoder.copyBufferToBuffer(values, 0, readback, 0, sampleBytes)
        }
        device.queue.submit([encoder.finish()])
        await readback.mapAsync(GPUMapMode.READ)
        const mapped = readback.getMappedRange()
        if (gpu) {
          const count = new Uint32Array(mapped, 0, 1)[0]
          if (count > vertexBytes / 16 || count % 3)
            throw Error('Invalid GPU triangle count')
          const vertices = new Float32Array(mapped, 4, count * 4)
          const positions = new Float32Array(count * 3)
          for (let i = 0; i < count; i++)
            positions.set(vertices.subarray(i * 4, i * 4 + 3), i * 3)
          return positions
        }
        const valuesCopy = new Float32Array(mapped).slice()
        return await extractOnWorker(
          worker,
          { values: valuesCopy, low: paddedLow, step, cells },
          [valuesCopy.buffer]
        )
      } finally {
        buffers.forEach((buffer) => buffer.destroy())
        texture.destroy()
      }
    },
  }
}

export async function buildMesh(
  device,
  packed,
  mode,
  resolution,
  webgl,
  { isCurrent = () => true, smooth = false, detailFor = () => resolution } = {}
) {
  const extractor = await createExtractor(device, mode)
  const geometryCache = new Map()
  const model = new Group()
  let uniqueTriangles = 0
  let drawnTriangles = 0
  try {
    for (const body of packed.bodies) {
      if (!isCurrent())
        throw new DOMException('Preview superseded', 'AbortError')
      const source = body.prototype ?? body
      let geometry = geometryCache.get(source)
      if (!geometry) {
        const positions = await extractor.extract(
          source,
          detailFor(source),
          isCurrent
        )
        geometry = new BufferGeometry()
        geometry.setAttribute(
          'position',
          new Float32BufferAttribute(positions, 3)
        )
        if (smooth) {
          const indexed = mergeVertices(geometry, 1e-6)
          geometry.dispose()
          geometry = indexed
        }
        geometry.computeVertexNormals()
        geometryCache.set(source, geometry)
        uniqueTriangles += positions.length / 9
      }
      const Material = webgl ? MeshStandardMaterial : MeshStandardNodeMaterial
      const material = new Material({ side: DoubleSide })
      applyFieldMaterial(material, body.material)
      const mesh = new Mesh(geometry, material)
      if (body.matrix) {
        mesh.matrixAutoUpdate = false
        mesh.matrix.copy(body.matrix)
      }
      model.add(mesh)
      drawnTriangles +=
        (geometry.index?.count ?? geometry.attributes.position.count) / 3
    }
  } catch (error) {
    for (const geometry of geometryCache.values()) geometry.dispose()
    for (const mesh of model.children) mesh.material.dispose()
    throw error
  } finally {
    extractor.dispose()
  }
  if (!drawnTriangles) throw Error('Mesh is empty')
  return {
    model,
    uniqueFields: geometryCache.size,
    uniqueTriangles,
    drawnTriangles,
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
