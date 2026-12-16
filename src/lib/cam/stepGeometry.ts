import {
  BufferGeometry,
  Color,
  InterleavedBuffer,
  InterleavedBufferAttribute,
  Vector3,
} from 'three'
import type { StepMesh } from 'occt-import-js'
import { planarFace } from '@src/lib/cam/facing'
import type { ImportedModel } from '@src/clientSideScene/localRenderer/host'

/** Keep the original B-rep ranges for CAM in millimetres. Only the draw
 * buffers use the renderer's Y-up metres and interleaved triangle layout. */
export function stepGeometry(meshes: StepMesh[]) {
  const ranges = meshes.flatMap((mesh, body) =>
    mesh.brep_faces.map(({ first, last }) => ({
      body,
      mesh,
      first: first * 3,
      end: (last + 1) * 3,
    }))
  )
  function resolve(id: number) {
    const { mesh, first, end } = ranges[id]
    const points: Vector3[] = []
    for (let i = first; i < end; i++)
      points.push(
        new Vector3().fromArray(
          mesh.attributes.position.array,
          mesh.index.array[i] * 3
        )
      )
    return planarFace({ id, uuid: null }, points)
  }
  function build(): ImportedModel {
    const edges: number[] = []
    const faces: ImportedModel['faces'] = []
    for (const [id, { mesh, body, first, end }] of ranges.entries()) {
      if (end <= first) continue
      const { attributes, index } = mesh
      const data = new Float32Array((end - first) * 6)
      const boundary = new Map<number, number>()
      const count = attributes.position.array.length / 3
      const point = new Vector3()
      const normal = new Vector3()
      const a = new Vector3(),
        b = new Vector3()
      for (let i = first; i < end; i++) {
        const vertex = index.array[i]
        const next = index.array[i % 3 === 2 ? i - 2 : i + 1]
        // Internal triangle edges cancel in pairs within a B-rep face.
        const key = Math.min(vertex, next) * count + Math.max(vertex, next)
        if (!boundary.delete(key)) boundary.set(key, i)
        point.fromArray(attributes.position.array, vertex * 3)
        if (attributes.normal)
          normal.fromArray(attributes.normal.array, vertex * 3)
        else if (i % 3 === 0) {
          a.fromArray(attributes.position.array, next * 3).sub(point)
          b.fromArray(attributes.position.array, index.array[i + 2] * 3).sub(
            point
          )
          normal.crossVectors(a, b).normalize()
        }
        const offset = (i - first) * 6
        data[offset] = point.x / 1000
        data[offset + 1] = point.z / 1000
        data[offset + 2] = -point.y / 1000
        data[offset + 3] = normal.x
        data[offset + 4] = normal.z
        data[offset + 5] = -normal.y
      }
      for (const i of boundary.values()) {
        for (const j of [i, i % 3 === 2 ? i - 2 : i + 1]) {
          const offset = (j - first) * 6
          edges.push(data[offset], data[offset + 1], data[offset + 2])
        }
      }
      const buffer = new InterleavedBuffer(data, 6)
      const geometry = new BufferGeometry()
      geometry.setAttribute(
        'position',
        new InterleavedBufferAttribute(buffer, 3, 0)
      )
      geometry.setAttribute(
        'normal',
        new InterleavedBufferAttribute(buffer, 3, 3)
      )
      faces.push({
        id: String(id),
        body,
        geometry,
        color: mesh.color ? new Color(...mesh.color) : new Color(0xb7bcc3),
      })
    }
    return { faces, edges }
  }
  return { build, resolve }
}
