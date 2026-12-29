import type { KITTYCAD_GLTF_BREP } from '@src/clientSideScene/localRenderer/KITTYCAD_GLTF'
import { BrepAttachmentResolver } from '@src/clientSideScene/localRenderer/mbd/attachment'
import { expect, it } from 'vitest'

const uuid = (value: string) => ({ extras: { KITTYCAD: { uuid: value } } })

it.each([
  [0, 2 * Math.PI],
  [0.3 + 2 * Math.PI, 0.3],
])('uses the full diameter of a planar disk from %f to %f', (start, end) => {
  const resolver = new BrepAttachmentResolver({
    solids: [],
    shells: [],
    vertices: [],
    faces: [{ surface: [0, 1], loops: [[0, 1]], ...uuid('disk') }],
    loops: [{ edges: [[0, 1]] }],
    edges: [{ curve: [0, 1], t: [start, end], closed: true, ...uuid('rim') }],
    surfaces: [
      {
        type: 'plane',
        plane: { origin: [0, 0, 0], xAxis: [1, 0, 0], yAxis: [0, 1, 0] },
        ...uuid('surface'),
      },
    ],
    curves3D: [{ type: 'circle', circle: { radius: 0.01 } }],
  })
  const disk = { type: 'entity', id: 'disk' } as const
  const point = (x: number, y: number) =>
    resolver.resolve(disk, { type: 'normalizedPos', x, y })?.toArray()

  expect(point(0.5, 0)).toEqual([0, -0.01, 0])
  expect(point(0.5, 1)).toEqual([0, 0.01, 0])
  expect(point(0, 0.5)).toEqual([-0.01, 0, 0])
  expect(point(1, 0.5)).toEqual([0.01, 0, 0])
})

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

function halfCylinder(): KITTYCAD_GLTF_BREP {
  const circle = (z: number): KITTYCAD_GLTF_BREP['curves3D'][number] => ({
    type: 'circle',
    circle: {
      origin: [0, 0, z],
      xAxis: [1, 0, 0],
      yAxis: [0, 1, 0],
      radius: 0.006,
    },
  })
  return {
    solids: [],
    shells: [],
    vertices: [
      [0.006, 0, 0],
      [-0.006, 0, 0],
      [-0.006, 0, 0.01],
      [0.006, 0, 0.01],
    ],
    faces: [{ surface: [0, 1], loops: [[0, 1]], ...uuid('wall') }],
    loops: [
      {
        edges: [
          [0, 1],
          [1, 1],
          [2, -1],
          [3, -1],
        ],
      },
    ],
    edges: [
      { curve: [0, 1], t: [0, Math.PI], start: 0, end: 1, ...uuid('bottom') },
      { curve: [1, 1], t: [0, 0.01], start: 1, end: 2, ...uuid('left') },
      { curve: [2, 1], t: [0, Math.PI], start: 3, end: 2, ...uuid('top') },
      { curve: [3, 1], t: [0, 0.01], start: 0, end: 3, ...uuid('right') },
    ],
    surfaces: [
      {
        type: 'cylinder',
        cylinder: {
          origin: [0, 0, 0],
          xAxis: [1, 0, 0],
          yAxis: [0, 1, 0],
          radius: 0.006,
        },
        ...uuid('surface'),
      },
    ],
    curves3D: [
      circle(0),
      { type: 'line', line: { origin: [-0.006, 0, 0], direction: [0, 0, 1] } },
      circle(0.01),
      { type: 'line', line: { origin: [0.006, 0, 0], direction: [0, 0, 1] } },
    ],
  }
}

const wall = { type: 'entity', id: 'wall' } as const
const middle = { type: 'normalizedPos', x: 0.5, y: 0.5 } as const

it.each([1, -1])(
  'places a control frame on the visible half of an extruded arc (side %i)',
  (side) => {
    const brep = halfCylinder()
    if (side < 0) {
      for (const i of [0, 2]) {
        brep.edges[i].t = [Math.PI, 2 * Math.PI]
        brep.edges[i].curve[1] = -1
      }
    }
    const resolver = new BrepAttachmentResolver(brep)
    const point = resolver.resolveLeader(wall, middle)
    expect(point?.x).toBeCloseTo(0, 10)
    expect(point?.y).toBeCloseTo(side * 0.006, 10)
    expect(point?.z).toBeCloseTo(0.005, 10)
    expect(resolver.resolve(wall, middle)).toBeUndefined()
    expect(resolver.resolveLeader(wall, { type: 'centroid' })).toBeUndefined()
  }
)

it('rejects mismatched boundary arcs and faces with inner loops', () => {
  const mismatch = halfCylinder()
  mismatch.edges[2].t = [Math.PI, 2 * Math.PI]
  const cut = halfCylinder()
  cut.faces[0].loops.push([1, 1])
  for (const brep of [mismatch, cut]) {
    expect(
      new BrepAttachmentResolver(brep).resolveLeader(wall, middle)
    ).toBeUndefined()
  }
})
