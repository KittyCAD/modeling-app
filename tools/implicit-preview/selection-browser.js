import * as T from 'three'
import { WebGPURenderer } from 'three/webgpu'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { assignFaceUuids } from '@src/clientSideScene/localRenderer/LocalRenderer'
import { IntegerIdPicker } from '@src/clientSideScene/localRenderer/IntegerIdPicker'
import { getBodyEdges } from '@src/clientSideScene/localRenderer/EdgeRenderer'

export async function check(url, count) {
  const gltf = await new GLTFLoader().parseAsync(
    await (await fetch(url)).arrayBuffer(),
    ''
  )
  const planes = assignFaceUuids(gltf)
  const boundary = gltf.userData.gltfExtensions.KITTYCAD_boundary_representation
  const supports = Object.fromEntries(
    boundary.faces.map((face) => {
      const [index, sign] = face.surface
      const surface = boundary.surfaces[index]
      const id = face.extras.KITTYCAD.uuid
      if (surface.type === 'cylinder') {
        return [
          id,
          {
            radius: surface.cylinder.radius,
            origin: surface.cylinder.origin,
            sign,
          },
        ]
      }
      const { origin, xAxis, yAxis } = surface.plane
      const n = new T.Vector3(...xAxis)
        .cross(new T.Vector3(...yAxis))
        .multiplyScalar(sign)
      return [
        id,
        [...n.toArray(), n.dot(new T.Vector3(...origin))].map(
          (v) => Math.round(v * 1e6) || 0
        ),
      ]
    })
  )
  const edges = getBodyEdges(gltf)
  const faces = []
  gltf.scene.traverse((o) => {
    if (o.isMesh) {
      faces.push(o)
    }
  })
  const renderer = new WebGPURenderer({ antialias: true })
  await renderer.init()
  const w = 960,
    h = 640
  renderer.setSize(w, h)
  document.body.style.margin = '0'
  document.body.replaceChildren(renderer.domElement)
  const camera = new T.OrthographicCamera(
    -0.048,
    0.048,
    0.032,
    -0.032,
    0.00001,
    1
  )
  const scene = new T.Scene()
  scene.background = new T.Color(0x182334)
  scene.add(gltf.scene, new T.HemisphereLight(0xeaf4ff, 0x9db0cf, 1.55))
  const sun = new T.DirectionalLight(0xfff7ee, 2.25)
  sun.position.set(-3, 6, 4)
  scene.add(sun)
  scene.updateMatrixWorld(true)
  const picker = new IntegerIdPicker(renderer)
  picker.setTargets(faces, null)
  function aim(target, from, zoom) {
    camera.position.set(...from)
    camera.up.set(0, 0, -1)
    camera.lookAt(...target)
    camera.zoom = zoom
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld(true)
    picker.invalidate()
  }
  async function pick(x = w / 2, y = h / 2) {
    const hit = await picker.pick({
      x,
      y,
      streamWidth: w,
      streamHeight: h,
      camera,
    })
    if (!hit || hit.stale) {
      throw Error('missing or stale picker buffer')
    }
    return hit.target?.userData.faceUuid ?? null
  }
  aim([0, 0, 0], [0, 0.12, 0], 1)
  const top = await pick(480, 330)
  const outside = await pick(30, 320)
  const holes = []
  for (let i = 0; i < count; i++) {
    holes.push(await pick(120 + 80 * (i % 10), 545 - 50 * Math.floor(i / 10)))
  }
  aim([0, 0, 0], [0, -0.12, 0], 1)
  const bottom = await pick(480, 330)
  const sides = []
  for (const [x, z] of [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ]) {
    aim([0, 0.006, 0], [x * 0.12, 0.006, z * 0.12], 1)
    sides.push(await pick())
  }
  aim([-0.036, 0.012, 0.0225], [-0.036, 0.1, 0.0225], 12)
  const rim = await pick(480 + 135, 320)
  // Look obliquely through the opening to hit the inside of the far wall.
  aim([0, 0.012, 0], [-0.006, 0.036, 0], 1)
  const bores = []
  for (let i = 0; i < count; i++) {
    const p = new T.Vector3(
      -0.036 + 0.008 * (i % 10),
      0.012,
      0.0225 - 0.005 * Math.floor(i / 10)
    ).project(camera)
    bores.push(await pick(((1 + p.x) * w) / 2, ((1 - p.y) * h) / 2))
  }
  aim([-0.036, 0.012, 0.0225], [-0.042, 0.036, 0.0225], 10)
  const bore = await pick()
  for (const face of faces) {
    face.material = new T.MeshStandardMaterial({
      color: face.userData.faceUuid === bore ? 0xff913f : 0x9bbcd2,
      roughness: 0.74,
    })
  }
  if (count > 1) {
    aim([0, 0.006, 0], [0.048, 0.125, 0.07], 0.78)
  } else {
    aim([-0.036, 0.012, 0.0225], [-0.038, 0.036, 0.0225], 15)
  }
  renderer.render(scene, camera)
  return {
    supports,
    bores,
    top,
    bottom,
    bore,
    sides,
    rim,
    holes,
    outside,
    edges: edges.length,
    planes: planes.size,
    ids: faces.map((f) => f.userData.faceUuid),
    gpu: renderer.backend.isWebGPUBackend === true,
  }
}
