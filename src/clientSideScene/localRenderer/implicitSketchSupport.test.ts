import type { KITTYCAD_GLTF_BREP } from '@src/clientSideScene/localRenderer/KITTYCAD_GLTF'
import { implicitSketchSupport } from '@src/clientSideScene/localRenderer/implicitSketchSupport'
import { BufferGeometry, Float32BufferAttribute, Mesh } from 'three'
import { expect, it } from 'vitest'

it('keeps the analytic plane origin and targets the trimmed face in millimeters', () => {
  const geometry = new BufferGeometry()
  geometry.setAttribute(
    'position',
    new Float32BufferAttribute(
      [0, 0.012, 0, 0.01, 0.012, 0, 0, 0.012, -0.006],
      3
    )
  )
  const mesh = new Mesh(geometry)
  const extras = { KITTYCAD: { uuid: 'cap' } }
  const brep: KITTYCAD_GLTF_BREP = {
    solids: [],
    shells: [],
    faces: [{ surface: [0, 1], loops: [], extras }],
    loops: [],
    edges: [],
    vertices: [],
    curves3D: [],
    surfaces: [
      {
        type: 'plane',
        plane: { origin: [0, 0.012, 0], xAxis: [1, 0, 0], yAxis: [0, 0, -1] },
        extras,
      },
    ],
  }
  const support = implicitSketchSupport(brep, 'cap', mesh)
  expect(support?.plane.origin).toMatchObject({ x: 0, y: -0, z: 12 })
  expect(support?.plane.y_axis?.y).toBe(1)
  expect(support?.plane.z_axis?.z).toBe(1)
  expect(support?.center.x).toBeCloseTo(10 / 3)
  expect(support?.center.y).toBeCloseTo(2)
  expect(support?.center.z).toBeCloseTo(12)
  expect(implicitSketchSupport(brep, 'other-face', mesh)).toBeUndefined()
  brep.faces.push(brep.faces[0])
  expect(implicitSketchSupport(brep, 'cap', mesh)).toBeUndefined()
})
