import { buildDrawnFaces } from '@src/clientSideScene/localRenderer/faceBatches'
import type {
  KITTYCAD_GLTF,
  KITTYCAD_GLTF_BREP,
} from '@src/clientSideScene/localRenderer/KITTYCAD_GLTF'
import type { StudioRenderer } from '@src/lib/studio/studio'
import { refineSolid } from '@src/lib/studio/tessellation'
import { Mesh } from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'

type Solid = {
  material: Mesh['material']
  sources: Map<Mesh, unknown>
  detailed: Mesh[]
}

// Accurate tessellation can reorder bodies and split faces. It omits PBR
// finishes, but the split faces retain the original face UUID in the B-rep.
// Only transfer a finish when the entire solid has one unambiguous source.
export function matchSolids(brep: KITTYCAD_GLTF_BREP, faces: readonly Mesh[]) {
  const byId = new Map<string, Mesh>()
  for (const face of faces) {
    const { faceUuid, materialIndex } = face.userData
    if (!faceUuid || materialIndex === undefined || byId.has(faceUuid)) return
    byId.set(faceUuid, face)
  }

  const solids = new Map<number, Solid>()
  const matched = new Set<string>()
  for (const solid of brep.solids) {
    let source: Mesh | undefined
    const sources = new Map<Mesh, unknown>()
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
        sources.set(face, brep.surfaces[brep.faces[index].surface[0]])
      }
    }
    if (!source || solids.has(solid.mesh)) return
    solids.set(solid.mesh, { material: source.material, sources, detailed: [] })
  }
  if (matched.size === byId.size) return solids
}

function triangles(faces: Mesh[]) {
  return faces.reduce(
    (n, { geometry }) =>
      n + (geometry.index ?? geometry.attributes.position).count / 3,
    0
  )
}

// Accurate glTF can omit small fillets. Refine from the complete viewport
// topology, prioritizing solids where the export has fewer faces.
export function exportFaces(solids: Solid[]) {
  const parts = solids.map(({ sources, detailed }) => {
    const missing = detailed.length < sources.size
    const base = missing ? [...sources.keys()] : detailed
    return { sources, missing, base, count: triangles(base) }
  })
  // Leave room under the path tracer's 128 MiB limit (96 bytes per triangle).
  const total = parts.reduce((n, part) => n + part.count, 0)
  let budget = Math.min(300_000, 1_300_000 - total)
  parts.sort((a, b) => Number(b.missing) - Number(a.missing))
  return parts.flatMap(({ sources, base, count }) => {
    if (budget <= 0 || count >= 80_000) return base
    const refined = refineSolid(sources, Math.min(80_000, count + budget))
    if (!refined) return base
    const extra = triangles(refined) - count
    if (extra <= 0) return base
    budget -= extra
    return refined
  })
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
  const solids = matchSolids(brep, view.sourceFaces)
  if (!solids) return

  const faces: Mesh[] = []
  gltf.scene.updateMatrixWorld(true)
  gltf.scene.traverse((mesh) => {
    if (mesh instanceof Mesh) faces.push(mesh)
  })
  for (const face of faces) {
    const index = gltf.parser.associations.get(face)?.meshes
    const solid = index === undefined ? undefined : solids.get(index)
    if (!solid) return
    face.material = solid.material
    solid.detailed.push(face)
  }
  const result = exportFaces([...solids.values()])
  if (result.length) return buildDrawnFaces(result)
}
