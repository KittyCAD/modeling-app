import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  Color,
  DirectionalLight,
  DoubleSide,
  HemisphereLight,
  Line,
  LineBasicMaterial,
  Mesh,
  MeshStandardMaterial,
  OrthographicCamera,
  PerspectiveCamera,
  Scene,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
} from 'three'
import { sampleEdge } from '@src/clientSideScene/localRenderer/sampleEdge'
import type { Body } from '@src/lib/openCascade/geometry'
import type { exportSketches } from '@src/lib/openCascade/sketchExport'

export interface SnapshotView {
  vantage: number[]
  center: number[]
  up: number[]
  fit: boolean
}

/** The worker renders the executed scene in KCL's Z-up millimetres without moving the editor camera. */
export async function renderSnapshot(
  bodies: Body[],
  sketches: Exclude<ReturnType<typeof exportSketches>, Error>,
  views: SnapshotView[]
) {
  const scene = new Scene()
  scene.background = new Color(0xf5f7fa)
  for (const body of bodies) {
    const { positions, normals, indices } = body.mesh
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(positions, 3))
    geometry.setAttribute('normal', new BufferAttribute(normals, 3))
    geometry.setIndex(new BufferAttribute(indices, 1))
    const c = body.material?.color
    const color = c
      ? new Color().setRGB(c.r, c.g, c.b, SRGBColorSpace)
      : new Color(0x7597b7)
    scene.add(
      new Mesh(
        geometry,
        new MeshStandardMaterial({ color, side: DoubleSide, roughness: 0.75 })
      )
    )
  }
  const { brep } = sketches
  const line = new LineBasicMaterial({ color: 0x193a61 })
  for (const segment of sketches.extras.KITTYCAD.sketches) {
    const edge = brep.edges[segment.edge]
    const points = sampleEdge(edge, brep.curves3D[edge.curve[0]], brep.vertices)
    if (points instanceof Error) return Promise.reject(points)
    for (const p of points) p.set(p.x, -p.z, p.y).multiplyScalar(1000)
    scene.add(new Line(new BufferGeometry().setFromPoints(points), line))
  }
  const bounds = new Box3().setFromObject(scene)
  if (bounds.isEmpty())
    return Promise.reject(new Error('No visible geometry to render'))
  const radius = Math.max(bounds.getSize(new Vector3()).length() / 2, 1e-5)
  const light = new DirectionalLight(0xffffff, 2.2)
  scene.add(light, new HemisphereLight(0xffffff, 0xc0ccd8, 1.65))
  const columns = views.length > 1 ? 2 : 1
  const rows = Math.ceil(views.length / columns)
  const tile = columns === 1 ? 768 : 448
  const canvas = new OffscreenCanvas(columns * tile, rows * tile)
  const renderer = new WebGLRenderer({
    canvas,
    antialias: true,
    preserveDrawingBuffer: true,
  })
  try {
    renderer.setScissorTest(true)
    for (const [i, view] of views.entries()) {
      const eye = new Vector3().fromArray(view.vantage)
      const target = new Vector3().fromArray(view.center)
      const direction = eye.clone().sub(target).normalize()
      const up = new Vector3().fromArray(view.up)
      if (!direction.lengthSq() || !up.clone().cross(direction).lengthSq())
        return Promise.reject(new Error('Invalid camera'))
      const span = radius * 1.08
      const distance = eye.distanceTo(target)
      const camera = view.fit
        ? new OrthographicCamera(
            -span,
            span,
            span,
            -span,
            0.01 * radius,
            6 * radius
          )
        : new PerspectiveCamera(
            45,
            1,
            distance / 10000,
            distance + bounds.distanceToPoint(target) + 4 * radius
          )
      if (view.fit) {
        bounds.getCenter(target)
        eye.copy(target).addScaledVector(direction, 3 * radius)
      }
      camera.up.copy(up)
      camera.position.copy(eye)
      camera.lookAt(target)
      light.position
        .copy(direction)
        .addScaledVector(up.normalize(), 0.65)
        .addScaledVector(up.cross(direction), -0.4)
      const x = (i % columns) * tile,
        y = (rows - 1 - Math.floor(i / columns)) * tile
      renderer.setViewport(x, y, tile, tile)
      renderer.setScissor(x, y, tile, tile)
      renderer.render(scene, camera)
    }
    // Leave room for base64 and diagnostics in the broker's 64 KiB result envelope.
    for (const quality of [0.88, 0.68, 0.45, 0.25]) {
      const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality })
      if (blob.type === 'image/jpeg' && blob.size <= 36000)
        return btoa(
          String.fromCharCode(...new Uint8Array(await blob.arrayBuffer()))
        )
    }
    return Promise.reject(
      new Error('Snapshot exceeds the Zookeeper image budget')
    )
  } finally {
    renderer.dispose()
    renderer.forceContextLoss()
  }
}
