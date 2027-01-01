import {
  Box3,
  InstancedMesh,
  LoadingManager,
  Matrix4,
  Mesh,
  Vector3,
} from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'meshoptimizer'

export interface Part {
  points: Float64Array
  indices: Uint32Array
}
export interface Model {
  name: string
  parts: Part[]
  triangles: number
  span: number
}
// A Zoo GLB can store each face of one solid as a different primitive.
// Join siblings before edge welding so section loops can cross those seams.
function mergeParts(pieces: Part[]): Part {
  if (pieces.length === 1) return pieces[0]
  const points = new Float64Array(
    pieces.reduce((n, p) => n + p.points.length, 0)
  )
  const indices = new Uint32Array(
    pieces.reduce((n, p) => n + p.indices.length, 0)
  )
  let point = 0,
    index = 0
  for (const piece of pieces) {
    points.set(piece.points, point)
    for (const i of piece.indices) indices[index++] = i + point / 3
    point += piece.points.length
  }
  return { indices, points }
}
export async function loadModel(
  file: File,
  companions: File[]
): Promise<Model | Error> {
  const urls: string[] = []
  const manager = new LoadingManager()
  manager.setURLModifier((uri) => {
    if (uri.startsWith('data:') || uri.startsWith('blob:')) return uri
    const name = decodeURIComponent(uri.replace(/^.*[\\/]/, ''))
    const resource = companions.find((entry) => entry.name === name)
    if (!resource) {
      // GLTFLoader requires a URL here. Never fall back to a network request.
      // eslint-disable-next-line suggest-no-throw/suggest-no-throw
      throw new Error(
        'Include ' + name + ' with your glTF, or use an embedded GLB.'
      )
    }
    const url = URL.createObjectURL(resource)
    urls.push(url)
    return url
  })
  const loader = new GLTFLoader(manager).setMeshoptDecoder(MeshoptDecoder)
  try {
    const { scene, parser } = await loader.parseAsync(
      await file.arrayBuffer(),
      ''
    )
    if (!scene) return new Error('No visible scene in this glTF.')
    scene.updateMatrixWorld(true)
    const grouped = new Map<string, Part[]>()
    const bounds = new Box3()
    let triangles = 0
    const pt = new Vector3()
    const meshes: Mesh[] = []
    scene.traverseVisible((node) => {
      if (node instanceof Mesh) meshes.push(node)
    })
    for (const mesh of meshes) {
      const parent = mesh.parent
      const ref = parser.associations.get(mesh)?.meshes
      const group =
        parent &&
        ref !== undefined &&
        parser.associations.get(parent)?.meshes === ref
          ? parent.id
          : mesh.id
      const geom = mesh.geometry
      const pos = geom.getAttribute('position')
      if (!pos) continue
      const count = mesh instanceof InstancedMesh ? mesh.count : 1
      const instance = new Matrix4()
      const matrix = new Matrix4()
      const n = geom.index?.count ?? pos.count
      if (n % 3 !== 0 || n === 0) continue
      triangles += (count * n) / 3
      if (triangles > 500000)
        return new Error(
          'This prototype supports up to 500,000 triangles. Try a lighter export.'
        )
      for (let j = 0; j < count; j++) {
        if (mesh instanceof InstancedMesh) mesh.getMatrixAt(j, instance)
        matrix.multiplyMatrices(mesh.matrixWorld, instance)
        const points = new Float64Array(3 * pos.count)
        for (let i = 0; i < pos.count; i++) {
          mesh
            .getVertexPosition(i, pt)
            .applyMatrix4(matrix)
            .multiplyScalar(1000)
          if (!Number.isFinite(pt.lengthSq()))
            return new Error('Invalid vertex coordinates.')
          pt.toArray(points, i * 3)
          bounds.expandByPoint(pt)
        }
        const indices = new Uint32Array(n)
        for (let i = 0; i < n; i++) {
          const index = geom.index?.getX(i) ?? i
          if (index >= pos.count) return new Error('Invalid triangle indices.')
          indices[i] = index
        }
        const key = group + ':' + j
        const parts = grouped.get(key) ?? []
        parts.push({ points, indices })
        grouped.set(key, parts)
      }
    }
    const parts = Array.from(grouped.values(), mergeParts)
    const center = bounds.getCenter(new Vector3())
    const span = bounds.getSize(new Vector3()).length()
    if (!parts.length || !(span > 0))
      return new Error('No visible triangles in this glTF scene.')
    for (const { points } of parts) {
      for (let i = 0; i < points.length; i += 3) {
        points[i] -= center.x
        points[i + 1] -= center.y
        points[i + 2] -= center.z
      }
    }
    return { name: file.name, parts, triangles, span }
  } finally {
    for (const url of urls) URL.revokeObjectURL(url)
  }
}
