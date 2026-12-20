import { disposeObject3D } from '@src/clientSideScene/localRenderer/modelExport'
import type { Vec } from '@src/lib/javascriptPages/composition'
import { Box3, Group, Matrix4, Mesh, type Object3D, Vector3 } from 'three'
import { createLocalModelLoader } from '@src/clientSideScene/localRenderer/localModelLoader'
import {
  EdgeRenderer,
  getSolidEdges,
} from '@src/clientSideScene/localRenderer/EdgeRenderer'
import { assignFaceUuids } from '@src/clientSideScene/localRenderer/LocalRenderer'
import { applyFaceDepthBias } from '@src/clientSideScene/localRenderer/faceDepthBias'

export interface Part {
  id: string
  center: Vec
  size: Vec
  model: Group
  edges?: EdgeRenderer['lines']
}
export interface Assembly {
  parts: Map<string, Part>
  setBackfaceColor: (color: string) => void
  dispose: () => void
}
const toCad = new Matrix4()
  .makeRotationX(Math.PI / 2)
  .scale(new Vector3(1000, 1000, 1000))
export const cadToGltf = toCad.clone().invert()

function rounded(v: Vector3): Vec {
  const round = (n: number) => Math.round(n * 1000) / 1000
  return [round(v.x), round(v.y), round(v.z)]
}
/** Convert each installed glTF node into a separately placeable occurrence in CAD coordinates. */
export async function readAssembly(
  bytes: Uint8Array,
  owners: Map<string, string>
): Promise<Assembly> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.byteLength < 20 || view.getUint32(0, true) !== 0x46546c67)
    return Promise.reject(new Error('Expected a binary glTF assembly.'))
  const metadata = JSON.parse(
    new TextDecoder().decode(bytes.subarray(20, 20 + view.getUint32(12, true)))
  )
  if (
    [...(metadata.images ?? []), ...(metadata.buffers ?? [])].some(
      (v: { uri?: string }) => v.uri && !v.uri.startsWith('data:')
    )
  )
    return Promise.reject(
      new Error('The engine returned an assembly with external resources.')
    )
  const loader = createLocalModelLoader()
  const gltf = await loader.parse(bytes)
  const facePlanes = assignFaceUuids(gltf)
  applyFaceDepthBias(gltf.scene, facePlanes)
  const brep = gltf.userData.gltfExtensions?.KITTYCAD_boundary_representation
  const solidByMesh = new Map(
    brep?.solids.map((solid, index) => [solid.mesh, index])
  )
  const renderers = new Map<number, EdgeRenderer>()
  const dispose = () => {
    for (const renderer of renderers.values()) renderer.dispose()
    disposeObject3D(gltf.scene)
  }
  const meshOwners = new Map<number, string>()
  for (const solid of metadata.extensions?.KITTYCAD_boundary_representation
    ?.solids ?? []) {
    const name = owners.get(solid.extras?.KITTYCAD?.uuid)
    if (name) meshOwners.set(solid.mesh, name)
  }
  const groups = new Map<
    Object3D,
    { name: string; model: Group; solid?: number }
  >()
  gltf.scene.updateMatrixWorld(true)
  gltf.scene.traverse((mesh) => {
    if (!(mesh instanceof Mesh)) return
    let node: Object3D | null = mesh
    while (node && gltf.parser.associations.get(node)?.nodes === undefined)
      node = node.parent
    if (!node) return
    const index = gltf.parser.associations.get(node)!.nodes!
    const definition = metadata.nodes[index]
    let entry = groups.get(node)
    if (!entry) {
      const name = meshOwners.get(definition.mesh) ?? definition.name ?? 'body'
      const solid =
        definition.extensions?.KITTYCAD_boundary_representation?.solid ??
        solidByMesh.get(definition.mesh)
      groups.set(node, (entry = { name, model: new Group(), solid }))
    }
    const copy = new Mesh(mesh.geometry, mesh.material)
    copy.matrixAutoUpdate = false
    copy.matrix.multiplyMatrices(toCad, mesh.matrixWorld)
    entry.model.add(copy)
  })
  const counts = new Map<string, number>()
  for (const { name } of groups.values())
    counts.set(name, (counts.get(name) ?? 0) + 1)
  const parts = new Map<string, Part>()
  for (const { name, model, solid } of groups.values()) {
    model.updateMatrixWorld(true)
    const bounds = new Box3().setFromObject(model, true)
    const center = rounded(bounds.getCenter(new Vector3()))
    const size = rounded(bounds.getSize(new Vector3()))
    const id =
      counts.get(name) === 1 && name !== 'body'
        ? name
        : name + '@' + center.join(',')
    if (parts.has(id)) {
      dispose()
      return Promise.reject(
        new Error('Overlapping GLB occurrences need distinct node names: ' + id)
      )
    }
    let edges: Part['edges']
    if (solid !== undefined) {
      let renderer = renderers.get(solid)
      if (!renderer) {
        renderer = new EdgeRenderer()
        renderer.buildEdges(gltf, getSolidEdges(gltf, solid))
        renderers.set(solid, renderer)
      }
      edges = renderer.lines
      // Engine B-rep curves are expressed in the exported scene's coordinates.
      edges.matrixAutoUpdate = false
      edges.matrix.multiplyMatrices(toCad, gltf.scene.matrixWorld)
    }
    parts.set(id, { id, center, size, model, edges })
  }
  if (!parts.size) {
    dispose()
    return Promise.reject(
      new Error('The assembly contains no renderable parts.')
    )
  }
  return { parts, setBackfaceColor: loader.setBackfaceColor, dispose }
}
