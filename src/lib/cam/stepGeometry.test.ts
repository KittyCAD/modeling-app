import { expect, it } from 'vitest'
import { Vector3 } from 'three'
import { stepGeometry } from '@src/lib/cam/stepGeometry'

it('maps a renderer pick to its STEP body in millimetres and omits the internal diagonal', () => {
  const sheet = (z: number) => ({
    attributes: {
      position: { array: [0, 0, z, 1000, 0, z, 1000, 2000, z, 0, 2000, z] },
    },
    index: { array: [0, 1, 2, 0, 2, 3] },
    brep_faces: [{ first: 0, last: 1 }],
  })
  const source = stepGeometry([sheet(0), sheet(500)])
  const { faces, edges } = source.build()
  expect(edges).toHaveLength(2 * 4 * 6)
  const upper = faces[1]
  expect(upper.body).toBe(1)
  expect(
    new Vector3().fromBufferAttribute(
      upper.geometry.getAttribute('position'),
      2
    )
  ).toEqual(new Vector3(1, 0.5, -2))
  const selected = source.resolve(Number(upper.id))
  if (selected instanceof Error) throw selected
  expect(selected.vertices[2]).toEqual(new Vector3(1000, 2000, 500))
  expect(selected.normal.z).toBe(1)
  for (const face of faces) face.geometry.dispose()
})
