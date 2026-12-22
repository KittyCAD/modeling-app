import type { GetSketchModePlane } from '@kittycad/lib'
import { packFieldScene } from '@src/clientSideScene/localRenderer/implicit/field'
import { implicitPatternCapRole } from '@src/clientSideScene/localRenderer/implicitSketchSupport'
import { Vector3 } from 'three'
import { expect, it } from 'vitest'

type XYZ = [number, number, number]

const identity: XYZ[] = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
]

function pattern(length: number, axes = identity, reflected?: true) {
  const bounds = [
    [0, 1, 4 + Math.min(length, 0)],
    [4, 5, 4 + Math.max(length, 0)],
  ]
  const nodes = [
    {
      op: 'base',
      origin: [2, 3, 4],
      x: [1, 0, 0],
      y: [0, 1, 0],
      normal: [0, 0, 1],
      length,
      curves: [['circle', [0, 0], 2]],
    },
  ]
  const instance = (body: string, origin: XYZ) => ({
    body,
    prototype: 'profile',
    bounds: [origin.map((v) => v - 12), origin.map((v) => v + 12)],
    transform: { axes, origin },
    reflected,
  })
  return packFieldScene({
    version: 2,
    revision: 1,
    prototypes: [{ id: 'profile', bounds, nodes }],
    bodies: [
      { body: 'seed', bounds, nodes },
      instance('copy', [10, 20, 30]),
      instance('sibling', [25, 35, 45]),
    ],
  })
}

it('keeps a reflected body out of field-derived sketch support', () => {
  const field = pattern(
    6,
    [
      [1, 0, 0],
      [0, -1, 0],
      [0, 0, 1],
    ],
    true
  )
  expect(
    implicitPatternCapRole(field, 'copy', plane([12, 17, 40], [0, 0, 1]))
  ).toBeUndefined()
})

function plane(origin: XYZ, normal: XYZ): GetSketchModePlane {
  const y =
    Math.abs(normal[2]) > 0.5 ? new Vector3(0, 1, 0) : new Vector3(0, 0, 1)
  const z = new Vector3(...normal)
  return {
    origin: new Vector3(...origin),
    x_axis: new Vector3().crossVectors(y, z),
    y_axis: y,
    z_axis: z,
  }
}

it('matches both translated caps using world planes rather than point equality', () => {
  const field = pattern(6)
  expect(
    implicitPatternCapRole(field, 'copy', plane([12, 23, 34], [0, 0, -1]))
  ).toBe('start')
  expect(
    implicitPatternCapRole(field, 'copy', plane([11, 24, 40], [0, 0, 1]))
  ).toBe('end')
})

it('rotates the sweep endpoints and cap normals with the copy', () => {
  const field = pattern(6, [
    [0, 0, 1],
    [0, 1, 0],
    [-1, 0, 0],
  ])
  expect(
    implicitPatternCapRole(field, 'copy', plane([6, 23, 32], [1, 0, 0]))
  ).toBe('start')
  expect(
    implicitPatternCapRole(field, 'copy', plane([0, 23, 32], [-1, 0, 0]))
  ).toBe('end')
})

it('uses physical bottom and top for a negative sweep', () => {
  const field = pattern(-6)
  expect(
    implicitPatternCapRole(field, 'copy', plane([12, 23, 28], [0, 0, -1]))
  ).toBe('start')
  expect(
    implicitPatternCapRole(field, 'copy', plane([12, 23, 34], [0, 0, 1]))
  ).toBe('end')
})

it('refuses a different owner, the seed, a wall, reversed winding and an offset cap', () => {
  const field = pattern(6)
  const cap = plane([12, 23, 40], [0, 0, 1])
  expect(implicitPatternCapRole(field, 'sibling', cap)).toBeUndefined()
  expect(implicitPatternCapRole(field, 'seed', cap)).toBeUndefined()
  expect(implicitPatternCapRole(field, 'missing', cap)).toBeUndefined()
  expect(
    implicitPatternCapRole(field, 'copy', plane([14, 23, 40], [1, 0, 0]))
  ).toBeUndefined()
  expect(
    implicitPatternCapRole(field, 'copy', plane([12, 23, 40], [0, 0, -1]))
  ).toBeUndefined()
  expect(
    implicitPatternCapRole(field, 'copy', plane([12, 23, 40.001], [0, 0, 1]))
  ).toBeUndefined()
})
