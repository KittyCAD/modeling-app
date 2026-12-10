import { requireIfc } from '@src/lib/ifcSpike/validation'
import { Mesh, Vector3 } from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import type { KITTYCAD_GLTF } from '@src/clientSideScene/localRenderer/KITTYCAD_GLTF'
import type { Geometry, MeshData } from '@src/lib/ifcSpike/model'

export async function readGeometry(
  bytes: Uint8Array,
  owners: Map<string, string>
): Promise<Geometry> {
  const gltf = (await new GLTFLoader().parseAsync(
    Uint8Array.from(bytes).buffer,
    ''
  )) as KITTYCAD_GLTF
  const faces =
    gltf.userData.gltfExtensions?.KITTYCAD_boundary_representation?.faces
  requireIfc(faces, 'Scene export did not include face identities.')
  const result: Geometry = new Map()
  const point = new Vector3()
  gltf.scene.updateMatrixWorld(true)
  gltf.scene.traverse((object) => {
    if (!(object instanceof Mesh)) return
    try {
      const link = gltf.parser.associations.get(object)
      if (link?.meshes === undefined || link.primitives === undefined) return
      const primitive =
        gltf.parser.json.meshes[link.meshes].primitives[link.primitives]
      const face = faces[primitive.extras?.KITTYCAD?.faceIndex]
      const body = owners.get(face?.extras?.KITTYCAD?.uuid)
      if (!body) return
      const mesh: MeshData = result.get(body) ?? { points: [], triangles: [] }
      result.set(body, mesh)
      const pos = object.geometry.getAttribute('position')
      const offset = mesh.points.length
      for (let i = 0; i < pos.count; i++)
        mesh.points.push(
          point
            .fromBufferAttribute(pos, i)
            .applyMatrix4(object.matrixWorld)
            .toArray()
        )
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
      for (const material of [object.material].flat()) material.dispose()
    }
  })
  return result
}
