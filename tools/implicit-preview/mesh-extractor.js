import { outwardTriangles } from './mesh-triangles.js'
import marcher from '@src/clientSideScene/localRenderer/implicit/march.wgsl?raw'
import extraction from './mesh-comparison.wgsl?raw'
import { BufferGeometry, BufferAttribute } from 'three'

import { tubeGeometry } from './mesh-tube.js'
import { turnGeometry } from './mesh-turn.js'
import { weldMeshPositions } from './mesh-weld.js'

const MAX_COMPACT_OUTPUT_BYTES = 64 * 1024 * 1024

// Only standalone sweeps can bypass the field. A CSG root must retain its cuts.
export function analyticMesh({ tube, turn }, pass) {
  if (turn) return turnGeometry(turn, pass)
  if (!tube) return null
  return tubeGeometry(tube, pass)
    ?.rotateX(-Math.PI / 2)
    .scale(0.001, 0.001, 0.001)
}

export const binding = (binding, buffer) => ({ binding, resource: { buffer } })

export function dispatch(encoder, pipeline, group, ...size) {
  const pass = encoder.beginComputePass()
  pass.setPipeline(pipeline)
  pass.setBindGroup(0, group)
  pass.dispatchWorkgroups(...size)
  pass.end()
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

export async function createExtractor(device, mode) {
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
        size: outwardTriangles.byteLength,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      })
    : null
  if (table) device.queue.writeBuffer(table, 0, outwardTriangles)

  return {
    dispose() {
      worker?.terminate()
      table?.destroy()
    },
    async extract(field, resolution, isCurrent) {
      const grid = gridFor(field.low, field.high, resolution)
      if (!gpu || resolution <= 64) return this.extractSlab(field, grid)
      const storageLimit = Math.min(
        device.limits.maxStorageBufferBindingSize,
        device.limits.maxBufferSize
      )
      const outputLimit = Math.min(MAX_COMPACT_OUTPUT_BYTES, storageLimit - 4)
      const sampleBytes = grid.cells.reduce((size, n) => size * (n + 1), 4)
      if (sampleBytes <= storageLimit) {
        // Keep one exact lattice and count the surface before allocating or
        // reading vertices. A complicated surface can still use bounded slabs.
        const compact = await this.extractSlab(field, grid, {
          outputLimit,
          isCurrent,
        })
        if (compact !== null) return compact
      }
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
      { low: paddedLow, step, cells, startZ = 0 },
      compact
    ) {
      const sampleBytes = cells.reduce((product, n) => product * (n + 1), 4)
      let vertexBytes = cells.reduce((product, n) => product * n, 15 * 16)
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
        let encoder = device.createCommandEncoder()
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
        const count = polygonize
          ? allocate(4, storage | GPUBufferUsage.COPY_DST)
          : null
        const emit = (commands, vertices) => {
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
            commands,
            polygonize,
            polygonGroup,
            ...cells.map((n) => Math.ceil(n / 4))
          )
        }
        if (compact) {
          // Every nonempty case emits at least three vertices. One dummy
          // vertex lets the regular polygonizer count without emitting.
          emit(encoder, allocate(16, storage))
          const size = allocate(
            4,
            GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST
          )
          encoder.copyBufferToBuffer(count, 0, size, 0, 4)
          device.queue.submit([encoder.finish()])
          await size.mapAsync(GPUMapMode.READ)
          const vertices = new Uint32Array(size.getMappedRange())[0]
          size.unmap()
          if (!compact.isCurrent())
            throw new DOMException('Preview superseded', 'AbortError')
          if (vertices % 3 || vertices * 16 > vertexBytes)
            throw Error('Invalid GPU triangle count')
          if (!vertices) return new Float32Array()
          vertexBytes = vertices * 16
          if (vertexBytes > compact.outputLimit) return null
          device.queue.writeBuffer(count, 0, new Uint32Array(1))
          encoder = device.createCommandEncoder()
        }
        const readback = allocate(
          gpu ? vertexBytes + 4 : sampleBytes,
          GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST
        )
        if (polygonize) {
          const vertices = allocate(vertexBytes, storage)
          emit(encoder, vertices)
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
          if (
            count % 3 ||
            count * 16 > vertexBytes ||
            (compact && count * 16 !== vertexBytes)
          )
            throw Error('Invalid GPU triangle count')
          const vertices = new Float32Array(mapped, 4, count * 4)
          const positions = new Float32Array(count * 3)
          for (
            let from = 0, to = 0;
            to < positions.length;
            from += 4, to += 3
          ) {
            positions[to] = vertices[from]
            positions[to + 1] = vertices[from + 1]
            positions[to + 2] = vertices[from + 2]
          }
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

export function finishGeometry(positions, smooth) {
  let geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(positions, 3))
  if (smooth) {
    const indexed = weldMeshPositions(positions)
    geometry.dispose()
    geometry = indexed
  }
  geometry.computeVertexNormals()
  return geometry
}
