import type { KITTYCAD_GLTF } from '@src/clientSideScene/localRenderer/KITTYCAD_GLTF'

// Whether two hiddenById maps hide the same objects. Used to avoid recalculating
// face batches, edges, sketches which are expensive.
export function hidesSameObjects(
  a: Readonly<Record<string, boolean>>,
  b: Readonly<Record<string, boolean>>
) {
  const ids = Object.keys(a)
  return (
    ids.length === Object.keys(b).length && ids.every((id) => a[id] === b[id])
  )
}

// The glTF meshes of hidden bodies. Each body has its own mesh, which its B-rep
// solid names along with the body's engine ID.
export function getHiddenBodyMeshes(
  gltf: KITTYCAD_GLTF,
  hiddenById: Readonly<Record<string, boolean>>
) {
  const hidden = new Set<number>()
  const brep = gltf.userData.gltfExtensions?.KITTYCAD_boundary_representation
  for (const { mesh, extras } of brep?.solids ?? []) {
    const id = extras?.KITTYCAD?.uuid
    if (id && hiddenById[id] === true) {
      hidden.add(mesh)
    }
  }
  return hidden
}

/**
 * Returns the indices of the B-rep edges that belong to hidden bodies and hidden sketches, so they can be left out when the edge lines are rebuilt.
 *
 * The B-rep edges that hidden bodies and sketches draw. Bodies are given by
 * their glTF mesh: each body has its own, with a primitive for each face.
 */
export function getHiddenEdges(
  gltf: KITTYCAD_GLTF,
  hiddenBodyMeshes: ReadonlySet<number>,
  hiddenById: Record<string, boolean>
) {
  const hidden = new Set<number>()
  const brep = gltf.userData.gltfExtensions?.KITTYCAD_boundary_representation
  if (brep && hiddenBodyMeshes.size > 0) {
    const meshes: { primitives?: { extras?: unknown }[] }[] =
      gltf.parser.json.meshes ?? []
    for (const meshIndex of hiddenBodyMeshes) {
      for (const { extras } of meshes[meshIndex]?.primitives ?? []) {
        const face = brep.faces[getFaceIndex(extras) ?? -1]
        for (const [loopIndex] of face?.loops ?? []) {
          for (const [edgeIndex] of brep.loops[loopIndex]?.edges ?? []) {
            hidden.add(edgeIndex)
          }
        }
      }
    }
  }
  for (const { edge, sketchId } of gltf.userData.KITTYCAD?.sketches ?? []) {
    if (sketchId && hiddenById[sketchId] === true) {
      hidden.add(edge)
    }
  }
  return hidden
}

// The B-rep face a glTF primitive draws, as assignFaceUuids reads it.
function getFaceIndex(extras: unknown) {
  const faceIndex = (extras as { KITTYCAD?: { faceIndex?: unknown } })?.KITTYCAD
    ?.faceIndex
  return typeof faceIndex === 'number' ? faceIndex : undefined
}
