import { buildDrawnFaces } from '@src/clientSideScene/localRenderer/faceBatches'
import type {
  KITTYCAD_GLTF,
  KITTYCAD_GLTF_BREP,
} from '@src/clientSideScene/localRenderer/KITTYCAD_GLTF'
import type { StudioRenderer } from '@src/lib/studio/studio'
import { Mesh } from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'

// Accurate tessellation can reorder bodies and split faces. It omits PBR
// finishes, but the split faces retain the original face UUID in the B-rep.
// Only transfer a finish when the entire solid has one unambiguous source.
export function matchFinishes(
  brep: KITTYCAD_GLTF_BREP,
  faces: readonly Mesh[]
) {
  const byId = new Map<string, Mesh>()
  for (const face of faces) {
    const { faceUuid, materialIndex } = face.userData
    if (!faceUuid || materialIndex === undefined || byId.has(faceUuid)) return
    byId.set(faceUuid, face)
  }

  const materials = new Map<number, Mesh['material']>()
  const matched = new Set<string>()
  for (const solid of brep.solids) {
    let source: Mesh | undefined
    for (const [shell] of solid.shells) {
      for (const [index] of brep.shells[shell].faces) {
        const id = brep.faces[index].extras?.KITTYCAD?.uuid
        if (!id) return
        const face = byId.get(id)
        if (!face) return
        source ??= face
        if (
          source.userData.bodyMeshIndex !== face.userData.bodyMeshIndex ||
          source.userData.materialIndex !== face.userData.materialIndex
        )
          return
        matched.add(id)
      }
    }
    if (!source || materials.has(solid.mesh)) return
    materials.set(solid.mesh, source.material)
  }
  if (matched.size === byId.size) return materials
}

export async function detailedFaces(
  view: NonNullable<ReturnType<StudioRenderer['getStudioView']>>
) {
  const files = await view.exportModel({
    type: 'gltf',
    storage: 'binary',
    presentation: 'compact',
    tessellation: { mode: 'accurate' },
    extras: ['geometry_uuids'],
  })
  const bytes = files?.find((file) => file.name.endsWith('.glb'))?.contents
  if (!bytes) return
  const gltf = (await new GLTFLoader().parseAsync(
    bytes.byteLength === bytes.buffer.byteLength
      ? bytes.buffer
      : bytes.slice().buffer,
    ''
  )) as KITTYCAD_GLTF
  const brep = gltf.userData.gltfExtensions?.KITTYCAD_boundary_representation
  if (!brep) return
  const materials = matchFinishes(brep, view.sourceFaces)
  if (!materials) return

  const faces: Mesh[] = []
  gltf.scene.updateMatrixWorld(true)
  gltf.scene.traverse((mesh) => {
    if (mesh instanceof Mesh) faces.push(mesh)
  })
  for (const face of faces) {
    const index = gltf.parser.associations.get(face)?.meshes
    const finish = index === undefined ? undefined : materials.get(index)
    if (!finish) return
    face.material = finish
  }
  if (faces.length) return buildDrawnFaces(faces)
}
