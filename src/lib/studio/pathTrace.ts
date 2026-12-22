import type { FrameSize } from '@src/clientSideScene/localRenderer/LocalRenderer'
import { buildBVH } from '@src/lib/studio/bvh'
import {
  backgrounds,
  floorGap,
  type Appearance,
} from '@src/lib/studio/appearance'
import { studioLighting } from '@src/lib/studio/lighting'
import shader from '@src/lib/studio/studio.wgsl?raw'
import {
  type Mesh,
  Object3D,
  OrthographicCamera,
  type PerspectiveCamera,
  Vector3,
} from 'three'

// lib.dom declares the WebGPU methods and flags but omits these namespaces.
declare const GPUBufferUsage: Record<
  'MAP_READ' | 'COPY_SRC' | 'COPY_DST' | 'UNIFORM' | 'STORAGE',
  GPUBufferUsageFlags
>
declare const GPUMapMode: { READ: GPUMapModeFlags }

const SAMPLES = 192
const BATCH = 4
// A 5x5 filter with steps 1, 2, and 4 reaches 14 pixels into the next strip.
const PAD = 16

type Camera = PerspectiveCamera | OrthographicCamera

// Layout follows Params in studio.wgsl. The first two vec4s hold strip and
// sample counters, followed by camera axes, the ground and the light panels.
function uniforms(
  camera: Camera,
  aspect: number,
  minY: number,
  span: number,
  appearance: Appearance
) {
  const { panels, ambient, feather } = studioLighting(appearance.lighting)
  const params = new Float32Array(36 + 12 * 11)
  const background = backgrounds[appearance.background]
  background?.toArray(params, 28)
  params[31] = background ? 1 : 0
  params.set([...ambient, feather], 32)
  new Uint32Array(params.buffer)[15] = panels.length
  const axis = (i: number) =>
    new Vector3().setFromMatrixColumn(camera.matrixWorld, i)
  const origin = camera.position.clone()
  const ortho = camera instanceof OrthographicCamera
  const halfHeight = ortho
    ? Math.max(
        camera.top - camera.bottom,
        (camera.right - camera.left) / aspect
      ) /
      (2 * camera.zoom)
    : Math.tan((camera.fov * Math.PI) / 360) *
      Math.max(1, camera.aspect / aspect)
  if (ortho) {
    origin.addScaledVector(axis(0), (camera.left + camera.right) / 2)
    origin.addScaledVector(axis(1), (camera.top + camera.bottom) / 2)
  }
  params.set([...origin.toArray(), Number(ortho)], 8)
  axis(0)
    .multiplyScalar(halfHeight * aspect)
    .toArray(params, 12)
  axis(1).multiplyScalar(halfHeight).toArray(params, 16)
  axis(2).negate().toArray(params, 20)
  // The orthographic viewport clips tightly around the model. Include its shadow.
  params.set(
    [
      minY - span * floorGap,
      span * 1e-5,
      camera.near,
      camera.far + (ortho ? 4 * span : 0),
    ],
    24
  )
  for (const [i, [x, y, z, w, h, intensity]] of panels.entries()) {
    const box = new Object3D()
    box.position.set(x, y, z)
    box.lookAt(0, 0, 0)
    const offset = 36 + 12 * i
    box.position.divideScalar(box.position.lengthSq()).toArray(params, offset)
    params[offset + 3] = intensity
    new Vector3(2 / w, 0, 0)
      .applyQuaternion(box.quaternion)
      .toArray(params, offset + 4)
    new Vector3(0, 2 / h, 0)
      .applyQuaternion(box.quaternion)
      .toArray(params, offset + 8)
  }
  return params
}

// WebGPU reports allocation and binding failures asynchronously. Pop both
// scopes before yielding so they cannot catch unrelated viewport work.
async function checked<T>(device: GPUDevice, submit: () => T) {
  device.pushErrorScope('out-of-memory')
  device.pushErrorScope('validation')
  let result: T
  let errors
  try {
    result = submit()
  } finally {
    errors = await Promise.all([device.popErrorScope(), device.popErrorScope()])
  }
  const error = errors.find(Boolean)
  if (error) return Promise.reject(new Error(error.message))
  return result
}

export async function renderPathTraced(
  device: GPUDevice,
  faces: readonly Mesh[],
  camera: Camera,
  { width, height }: FrameSize,
  cancelled: () => boolean,
  appearance: Appearance,
  progress?: (percent: number) => void
) {
  // Limit both memory and the amount of work in flight while orbiting.
  const rows = Math.min(height, Math.floor(600000 / width / 8) * 8)
  const count = width * (rows + 2 * PAD)
  const limit = Math.min(
    device.limits.maxStorageBufferBindingSize,
    device.limits.maxBufferSize
  )
  if (count * 16 > limit || device.limits.maxStorageBuffersPerShaderStage < 6)
    return
  const mesh = buildBVH(faces, limit, appearance.material)
  if (!mesh || cancelled()) return
  const params = uniforms(
    camera,
    width / height,
    mesh.minY,
    mesh.span,
    appearance
  )
  const counters = new Uint32Array(params.buffer)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const transparent = appearance.background === 'Transparent'
  const ctx = canvas.getContext('2d', { alpha: transparent })
  if (!ctx) return
  progress?.(0)
  const module = device.createShaderModule({ code: shader })
  const pipeline = (entryPoint: string) =>
    device.createComputePipelineAsync({
      layout: 'auto',
      compute: { module, entryPoint },
    })
  const [trace, filter, encode] = await Promise.all(
    ['integrate', 'denoise', 'encode'].map(pipeline)
  )
  const buffers: GPUBuffer[] = []
  const storage = GPUBufferUsage.STORAGE
  function buffer(size: number, usage = storage, data?: Float32Array) {
    const buf = device.createBuffer({ size, usage, mappedAtCreation: !!data })
    buffers.push(buf)
    if (data) {
      new Float32Array(buf.getMappedRange()).set(data)
      buf.unmap()
    }
    return buf
  }
  const upload = (data: Float32Array) => buffer(data.byteLength, storage, data)
  const { queue } = device
  try {
    const { uniform, inputs, forward, backward, output, pixels, read } =
      await checked(device, () => {
        const uniform = buffer(
          params.byteLength,
          GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
        )
        const color = buffer(count * 16)
        const guide = buffer(count * 16)
        const scratch = buffer(count * 16)
        const pixels = buffer(count * 4, storage | GPUBufferUsage.COPY_SRC)
        const read = buffer(
          count * 4,
          GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ
        )
        const bind = (
          pipe: GPUComputePipeline,
          bindings: Record<number, GPUBuffer>
        ) =>
          device.createBindGroup({
            layout: pipe.getBindGroupLayout(0),
            entries: Object.entries({ 0: uniform, ...bindings }).map(
              ([binding, buffer]) => ({
                binding: Number(binding),
                resource: { buffer },
              })
            ),
          })
        return {
          uniform,
          pixels,
          read,
          inputs: bind(trace, {
            1: upload(mesh.nodes),
            2: upload(mesh.triangles),
            3: upload(mesh.materials),
            4: color,
            5: guide,
            7: pixels,
          }),
          forward: bind(filter, { 4: color, 5: guide, 6: scratch, 7: pixels }),
          backward: bind(filter, { 4: scratch, 5: guide, 6: color, 7: pixels }),
          output: bind(encode, { 4: scratch, 7: pixels }),
        }
      })
    function run(pipe: GPUComputePipeline, group: GPUBindGroup) {
      queue.writeBuffer(uniform, 0, params)
      const encoder = device.createCommandEncoder()
      const pass = encoder.beginComputePass()
      pass.setPipeline(pipe)
      pass.setBindGroup(0, group)
      pass.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(counters[3] / 8))
      pass.end()
      queue.submit([encoder.finish()])
    }
    for (let y = 0; y < height; y += rows) {
      const first = Math.max(0, y - PAD)
      const end = Math.min(height, y + rows)
      const length = Math.min(height, end + PAD) - first
      counters.set([width, height, first, length, 0, BATCH, SAMPLES, 0])
      for (let s = 0; s < SAMPLES; s += BATCH) {
        if (cancelled()) return
        counters[4] = s
        run(trace, inputs)
        if ((s + BATCH) % (3 * BATCH) === 0) await queue.onSubmittedWorkDone()
      }
      const bytes = width * (end - y) * 4
      await checked(device, () => {
        for (const step of [1, 2, 4]) {
          counters[7] = step
          run(filter, step === 2 ? backward : forward)
        }
        run(encode, output)
        const cmd = device.createCommandEncoder()
        cmd.copyBufferToBuffer(pixels, (y - first) * width * 4, read, 0, bytes)
        queue.submit([cmd.finish()])
      })
      await read.mapAsync(GPUMapMode.READ, 0, bytes)
      const data = new Uint8ClampedArray(read.getMappedRange(0, bytes)).slice()
      read.unmap()
      if (cancelled() || (!transparent && !data[3])) return
      ctx.putImageData(new ImageData(data, width, end - y), 0, y)
      progress?.(Math.round((100 * end) / height))
    }
    return canvas
  } finally {
    for (const buffer of buffers) buffer.destroy()
  }
}
