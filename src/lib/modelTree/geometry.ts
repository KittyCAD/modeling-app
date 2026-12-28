import type { Geometry, MeshData } from '@src/lib/modelTree/model'
import { requireIfc } from '@src/lib/modelTree/validation'
import { Mesh, type Object3D, Vector3 } from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'

export async function readGeometry(
  bytes: Uint8Array,
  ids: ReadonlySet<string>
): Promise<Geometry> {
  const gltf = await new GLTFLoader().parseAsync(
    Uint8Array.from(bytes).buffer,
    ''
  )
  const solids: { extras?: { KITTYCAD?: { uuid?: string } } }[] | undefined =
    gltf.parser.json.extensions?.KITTYCAD_boundary_representation?.solids
  requireIfc(solids, 'Scene export did not include solid identities.')
  function bodyFor(object: Object3D): string | undefined {
    for (let node: Object3D | null = object; node; node = node.parent) {
      const index = gltf.parser.associations.get(node)?.nodes
      if (index === undefined) {
        continue
      }
      const solid =
        gltf.parser.json.nodes[index].extensions
          ?.KITTYCAD_boundary_representation?.solid
      if (typeof solid === 'number') {
        return solids?.[solid]?.extras?.KITTYCAD?.uuid
      }
    }
  }
  const result: Geometry = new Map()
  const point = new Vector3()
  gltf.scene.updateMatrixWorld(true)
  gltf.scene.traverse((object) => {
    if (!(object instanceof Mesh)) {
      return
    }
    try {
      const body = bodyFor(object)
      if (!body || !ids.has(body)) {
        return
      }
      const mesh: MeshData = result.get(body) ?? { points: [], triangles: [] }
      result.set(body, mesh)
      const pos = object.geometry.getAttribute('position')
      const offset = mesh.points.length
      for (let i = 0; i < pos.count; i++) {
        mesh.points.push(
          point
            .fromBufferAttribute(pos, i)
            .applyMatrix4(object.matrixWorld)
            .toArray()
        )
      }
      const index = object.geometry.getIndex()
      const mirrored = object.matrixWorld.determinant() < 0
      for (let i = 0; i < (index?.count ?? pos.count); i += 3) {
        const triangle = [i, i + 1, i + 2].map(
          (j) => offset + (index?.getX(j) ?? j)
        )
        mesh.triangles.push(mirrored ? triangle.reverse() : triangle)
      }
    } finally {
      object.geometry.dispose()
      for (const material of [object.material].flat()) {
        material.dispose()
      }
    }
  })
  return result
}
