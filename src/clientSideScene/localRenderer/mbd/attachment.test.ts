import type { KITTYCAD_GLTF_BREP } from '@src/clientSideScene/localRenderer/KITTYCAD_GLTF'
import { BrepAttachmentResolver } from '@src/clientSideScene/localRenderer/mbd/attachment'
import { expect, it } from 'vitest'

const uuid = (value: string) => ({ extras: { KITTYCAD: { uuid: value } } })

it('places a point on a planar face from its boundary on the surface axes', () => {
  // A 2 x 4 rectangle at y = 2. The surface's origin is not on the face, and
  // its Y axis points along -Z.
  const vertices: KITTYCAD_GLTF_BREP['vertices'] = [
    [1, 2, -1],
    [3, 2, -1],
    [3, 2, -5],
    [1, 2, -5],
  ]
  const brep: KITTYCAD_GLTF_BREP = {
    solids: [],
    shells: [],
    faces: [{ surface: [0, 1], loops: [[0, 1]], ...uuid('face') }],
    loops: [
      {
        edges: [
          [0, 1],
          [1, 1],
          [2, 1],
          [3, 1],
        ],
      },
    ],
    edges: vertices.map((_, i) => ({
      curve: [i, 1],
      t: [0, 1],
      start: i,
      end: (i + 1) % vertices.length,
      ...uuid(`edge${i}`),
    })),
    vertices,
    surfaces: [
      {
        type: 'plane',
        plane: { origin: [0, 2, 0], xAxis: [1, 0, 0], yAxis: [0, 0, -1] },
        ...uuid('surface'),
      },
    ],
    curves3D: vertices.map((origin) => ({
      type: 'line',
      line: { origin, direction: [1, 0, 0] },
    })),
  }
  const resolver = new BrepAttachmentResolver(brep)
  const face = { type: 'entity', id: 'face' } as const

  expect(
    resolver.resolve(face, { type: 'normalizedPos', x: 0.5, y: 0.5 })?.toArray()
  ).toEqual([2, 2, -3])
  expect(
    resolver.resolve(face, { type: 'normalizedPos', x: 0, y: 1 })?.toArray()
  ).toEqual([1, 2, -5])
  expect(
    resolver.resolve({ type: 'entity', id: 'missing' }, { type: 'centroid' })
  ).toBeUndefined()
})

it('places an edge leader within a reversed trimmed NURBS curve', () => {
  const brep: KITTYCAD_GLTF_BREP = {
    solids: [],
    shells: [],
    faces: [],
    loops: [],
    vertices: [
      [1.5, 0.75, 0],
      [0.5, 0.75, 0],
    ],
    surfaces: [],
    edges: [
      { curve: [0, -1], t: [0.25, 0.75], start: 0, end: 1, ...uuid('rim') },
    ],
    curves3D: [
      {
        type: 'nurbs',
        nurbs: {
          order: 3,
          controlPoints: [
            [0, 0, 0],
            [1, 2, 0],
            [2, 0, 0],
          ],
          knotVector: [0, 0, 0, 1, 1, 1],
        },
      },
    ],
  }
  const resolver = new BrepAttachmentResolver(brep)
  const rim = { type: 'entity', id: 'rim' } as const
  expect(
    resolver.resolve(rim, { type: 'normalizedPos', x: 0.25, y: 0.5 })?.toArray()
  ).toEqual([1.25, 0.9375, 0])
})
