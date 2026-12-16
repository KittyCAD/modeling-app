import { Mesh, Vector3, type BufferGeometry } from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import type { KITTYCAD_GLTF } from '@src/clientSideScene/localRenderer/KITTYCAD_GLTF'
import type { KclRuntime } from '@src/lib/kcl/execution/runtime'
import { planarFace, type PlanarFace } from '@src/lib/cam/facing'
import type { StepMesh } from 'occt-import-js'

function vertices(geometry: BufferGeometry, first: number, last: number) {
  const points: Vector3[] = []
  for (let i = 3 * first; i < 3 * (last + 1); i++) {
    points.push(
      new Vector3().fromBufferAttribute(
        geometry.getAttribute('position'),
        geometry.index?.getX(i) ?? i
      )
    )
  }
  return points
}

export function stepFace(
  meshes: StepMesh[],
  part: number,
  geometry: BufferGeometry,
  triangle: number
) {
  const ranges = meshes[part].brep_faces
  const index = ranges.findIndex(
    (r) => triangle >= r.first && triangle <= r.last
  )
  if (index < 0) return new Error('No STEP face at this point.')
  const id = meshes
    .slice(0, part)
    .reduce((n, m) => n + m.brep_faces.length, index)
  const { first, last } = ranges[index]
  return planarFace({ id, uuid: null }, vertices(geometry, first, last))
}

// STEP does not retain the engine's face IDs. Use the matching render's
// UUID-bearing triangulation for authored requests, never STEP face order.
export async function kclFaces(
  exportModel: KclRuntime['exportModel'],
  ids: string[]
) {
  const files = await exportModel({
    type: 'gltf',
    storage: 'binary',
    presentation: 'compact',
    tessellation: { mode: 'visual' },
    extras: ['geometry_uuids'],
  })
  const file = files?.find((f) => f.name.endsWith('.glb'))
  if (!file)
    return new Error('No face geometry was exported for this operation.')
  const gltf = (await new GLTFLoader().parseAsync(
    file.contents.slice().buffer,
    ''
  )) as KITTYCAD_GLTF
  const brep = gltf.userData.gltfExtensions?.KITTYCAD_boundary_representation
  const faces = new Map<string, PlanarFace | Error>()
  gltf.scene.updateMatrixWorld(true)
  gltf.scene.traverse((object) => {
    if (!(object instanceof Mesh)) return
    const ref = gltf.parser.associations.get(object)
    const mesh = ref?.meshes,
      primitive = ref?.primitives
    if (mesh === undefined || primitive === undefined) return
    const id: number | undefined =
      gltf.parser.json.meshes[mesh].primitives[primitive].extras?.KITTYCAD
        ?.faceIndex
    if (id === undefined) return
    const uuid = brep?.faces?.[id]?.extras?.KITTYCAD?.uuid
    if (!uuid || !ids.includes(uuid)) return
    const g: BufferGeometry = object.geometry
    const points = vertices(
      g,
      0,
      (g.index?.count ?? g.getAttribute('position').count) / 3 - 1
    )
    for (const p of points) {
      p.applyMatrix4(object.matrixWorld)
      p.set(p.x, -p.z, p.y).multiplyScalar(1000)
    }
    faces.set(uuid, planarFace({ id, uuid }, points))
  })
  return ids.map(
    (id) =>
      faces.get(id) ??
      new Error('The requested KCL face is absent from this render.')
  )
}
