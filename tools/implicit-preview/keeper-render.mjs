// Local-only paired render host. Geometry arrives from the real Engine worker.
import {
  AmbientLight,
  Box3,
  BufferAttribute,
  BufferGeometry,
  Color,
  DirectionalLight,
  DoubleSide,
  Mesh,
  MeshStandardMaterial,
  NeutralToneMapping,
  OrthographicCamera,
  RenderTarget,
  Scene,
  SRGBColorSpace,
  Vector3,
  WebGPURenderer,
} from 'three/webgpu'
import {
  meshFromPackedFieldScene,
  packFieldScene,
} from '@src/clientSideScene/localRenderer/implicit/field'
import Tessellator from '@src/clientSideScene/localRenderer/nativeBrep/worker?worker'

const directions = {
  top: [0, 1, 0],
  front: [0, 0, 1],
  right: [1, 0, 0],
  isometric: [1, 0.8, 1],
}
const toWorld = ([x, y, z]) => new Vector3(x, z, -y).multiplyScalar(0.001)
const toBytes = (value) => Uint8Array.fromBase64(value)

function jpeg(canvas) {
  return canvas
    .convertToBlob({ type: 'image/jpeg', quality: 0.94 })
    .then((blob) => blob.arrayBuffer())
    .then((buffer) => new Uint8Array(buffer).toBase64())
}

function cameraFor(bounds, name, padding) {
  const direction = directions[name]
  if (!direction) throw new Error(`Unsupported replay view: ${name}`)
  const box = new Box3().setFromPoints(bounds.map(toWorld))
  const center = box.getCenter(new Vector3())
  const depth = box.getSize(new Vector3()).length()
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.00001, depth * 8)
  camera.position
    .copy(center)
    .add(new Vector3(...direction).setLength(depth * 4))
  camera.up.set(...(name === 'top' ? [0, 0, -1] : [0, 1, 0]))
  camera.lookAt(center)
  camera.updateMatrixWorld()
  let radius = 0
  for (const x of [box.min.x, box.max.x])
    for (const y of [box.min.y, box.max.y])
      for (const z of [box.min.z, box.max.z]) {
        const point = new Vector3(x, y, z).applyMatrix4(
          camera.matrixWorldInverse
        )
        radius = Math.max(radius, Math.abs(point.x), Math.abs(point.y))
      }
  radius *= 1 + padding
  Object.assign(camera, {
    left: -radius,
    right: radius,
    top: radius,
    bottom: -radius,
  })
  camera.updateProjectionMatrix()
  return camera
}

function release(model) {
  const resources = new Set()
  model.traverse((object) => {
    if (object.geometry) resources.add(object.geometry)
    if (object.material) resources.add(object.material)
  })
  resources.forEach((resource) => resource.dispose())
}

export async function createRenderer({ size }) {
  if (!import.meta.env.DEV) throw new Error('Development only')
  if (!Number.isInteger(size) || size < 128 || size > 1024)
    throw new Error('Unsupported view size')
  const adapter = await navigator.gpu?.requestAdapter({
    powerPreference: 'high-performance',
  })
  if (!adapter) throw new Error('Headless Chromium did not expose WebGPU')
  const device = await adapter.requestDevice()
  const renderer = new WebGPURenderer({
    device,
    canvas: new OffscreenCanvas(size, size),
    antialias: false,
    reversedDepthBuffer: true,
  })
  await renderer.init()
  renderer.setSize(size, size, false)
  renderer.toneMapping = NeutralToneMapping
  const target = new RenderTarget(size, size, {
    colorSpace: SRGBColorSpace,
  })
  const scene = new Scene()
  scene.background = new Color('#ffffff')
  scene.add(new AmbientLight('#ffffff', 1.8))
  const light = new DirectionalLight('#ffffff', 1.9)
  light.position.set(0.8, 0.5, 1.4)
  scene.add(light)
  const tessellator = new Tessellator()
  let id = 0
  const native = (snapshot) =>
    new Promise((resolve, reject) => {
      const requestId = ++id
      const done = () => {
        clearTimeout(timeout)
        tessellator.removeEventListener('message', onMessage)
        tessellator.removeEventListener('error', onError)
      }
      const timeout = setTimeout(() => {
        done()
        reject(new Error('Native tessellation timed out'))
      }, 30000)
      const onError = () => {
        done()
        reject(new Error('Native tessellation worker failed'))
      }
      const onMessage = ({ data }) => {
        if (data.id !== requestId) return
        done()
        if (
          data.error ||
          data.omittedBodies?.length ||
          !data.positions?.length
        ) {
          reject(new Error(data.error ?? 'Native render omitted a body'))
          return
        }
        const geometry = new BufferGeometry()
        geometry.setAttribute(
          'position',
          new BufferAttribute(data.positions, 3)
        )
        geometry.setAttribute('normal', new BufferAttribute(data.normals, 3))
        resolve(
          new Mesh(
            geometry,
            new MeshStandardMaterial({ color: '#9da7b0', side: DoubleSide })
          )
        )
      }
      tessellator.addEventListener('message', onMessage)
      tessellator.addEventListener('error', onError)
      tessellator.postMessage({ id: requestId, snapshot, refinement: 0 }, [
        snapshot.buffer,
      ])
    })

  const info = adapter.info
  let rendering = false
  return {
    adapter: {
      vendor: info.vendor,
      architecture: info.architecture,
      device: info.device,
      description: info.description,
      fallback: info.isFallbackAdapter ?? null,
    },
    async render({ mode, payload, revision, bounds, views, padding }) {
      if (rendering) throw new Error('Overlapping screenshot revisions')
      if (
        !views.length ||
        views.length > 4 ||
        new Set(views).size !== views.length
      )
        throw new Error('Expected one to four distinct named views')
      rendering = true
      let model
      try {
        const prepareStart = performance.now()
        const bytes = toBytes(payload)
        if (mode === 'field') {
          const field = JSON.parse(new TextDecoder().decode(bytes))
          if (field.revision !== revision) throw new Error('Stale Engine field')
          model = meshFromPackedFieldScene(packFieldScene(field))
        } else if (mode === 'native') {
          model = await native(bytes)
        } else {
          throw new Error('Invalid screenshot mode')
        }
        const prepareMs = performance.now() - prepareStart
        scene.add(model)
        renderer.setRenderTarget(target)
        const images = []
        const collage = new OffscreenCanvas(
          size * (views.length > 1 ? 2 : 1),
          size * Math.ceil(views.length / 2)
        )
        const collageCtx = collage.getContext('2d')
        collageCtx.fillStyle = '#ffffff'
        collageCtx.fillRect(0, 0, collage.width, collage.height)
        for (const [i, view] of views.entries()) {
          const camera = cameraFor(bounds, view, padding)
          const start = performance.now()
          renderer.render(scene, camera)
          await device.queue.onSubmittedWorkDone()
          const rendered = performance.now()
          const raw = await renderer.readRenderTargetPixelsAsync(
            target,
            0,
            0,
            size,
            size
          )
          const read = performance.now()
          const canvas = new OffscreenCanvas(size, size)
          const ctx = canvas.getContext('2d')
          ctx.putImageData(
            new ImageData(new Uint8ClampedArray(raw), size, size),
            0,
            0
          )
          collageCtx.drawImage(canvas, (i % 2) * size, Math.floor(i / 2) * size)
          const data = await jpeg(canvas)
          images.push({
            view,
            data,
            renderMs: rendered - start,
            readbackMs: read - rendered,
            imageEncodeMs: performance.now() - read,
          })
        }
        const collageStarted = performance.now()
        const combined =
          views.length === 1 ? images[0].data : await jpeg(collage)
        return {
          revision,
          images,
          combined,
          prepareMs,
          collageMs: performance.now() - collageStarted,
        }
      } finally {
        renderer.setRenderTarget(null)
        if (model) {
          scene.remove(model)
          release(model)
        }
        rendering = false
      }
    },
    dispose() {
      tessellator.terminate()
      target.dispose()
      renderer.dispose()
      device.destroy()
    },
  }
}
