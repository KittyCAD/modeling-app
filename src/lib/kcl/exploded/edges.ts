import {
  EdgeRenderer,
  getBodyEdges,
  type DrawnEdge,
} from '@src/clientSideScene/localRenderer/EdgeRenderer'
import {
  fillEmptyBrepArrays,
  type KittyCadGltfMetadata,
} from '@src/clientSideScene/localRenderer/KITTYCAD_GLTF'

export function assemblyEdges(gltf: KittyCadGltfMetadata) {
  fillEmptyBrepArrays(gltf)
  const brep = gltf.userData.gltfExtensions?.KITTYCAD_boundary_representation
  if (!brep?.edges.length) return
  const { edges, curves3D, vertices } = brep
  const curves = { edges, curves3D, vertices }
  const all = getBodyEdges(gltf).map(({ index }) => ({ index }))
  const edgesById = new Map<string, Set<number>>()
  for (const solid of brep.solids) {
    const id = solid.extras?.KITTYCAD?.uuid
    if (!id) continue
    const indices = edgesById.get(id) ?? new Set<number>()
    for (const [shell] of solid.shells ?? [])
      for (const [face] of brep.shells[shell]?.faces ?? [])
        for (const [loop] of brep.faces[face]?.loops ?? [])
          for (const [index] of brep.loops[loop]?.edges ?? [])
            indices.add(index)
    edgesById.set(id, indices)
  }
  return (ids?: string[]) => {
    let edges: DrawnEdge[] = all
    if (ids) {
      const indices = new Set<number>()
      for (const id of ids)
        for (const index of edgesById.get(id) ?? []) indices.add(index)
      edges = Array.from(indices, (index) => ({ index }))
    }
    const renderer = new EdgeRenderer()
    renderer.buildCurves(curves, edges)
    return renderer
  }
}
