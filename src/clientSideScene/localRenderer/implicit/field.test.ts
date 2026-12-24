import {
  fieldMesh,
  meshFromPackedFieldScene,
  packField,
  packFieldScene,
} from '@src/clientSideScene/localRenderer/implicit/field'
import { Box3, Group, Mesh } from 'three'
import { MeshStandardNodeMaterial } from 'three/webgpu'
import { describe, expect, it, vi } from 'vitest'

function fixture() {
  return {
    version: 1,
    revision: 0,
    body: 'test',
    bounds: [
      [-2, -3, -4],
      [2, 3, 0],
    ],
    nodes: [
      {
        op: 'base',
        origin: [0, 0, 0],
        x: [1, 0, 0],
        y: [0, 1, 0],
        normal: [0, 0, 1],
        length: -4,
        curves: [['circle', [0, 0], 2]],
      },
    ],
  }
}
describe('ZDS field snapshot', () => {
  it('packs a finite helical sweep and rejects ambiguous sections', () => {
    const scene = fixture()
    const coil = {
      op: 'helicalSweep',
      origin: [0, 0, 0],
      x: [1, 0, 0],
      y: [0, 1, 0],
      normal: [0, 0, 1],
      radius: 20,
      wire: 2,
      angle: -5 * Math.PI,
      rise: -3,
    }
    const { data } = packField({ ...scene, nodes: [coil] })
    expect([data[3], data[7], data[11], data[15], data[16]]).toEqual([
      20,
      2,
      Math.fround(coil.angle),
      14,
      -3,
    ])
    for (const change of [
      { wire: 20 },
      { rise: 0.1 },
      { angle: 0 },
      { normal: coil.x },
      { wire: NaN },
    ]) {
      expect(() =>
        packField({ ...scene, nodes: [{ ...coil, ...change }] })
      ).toThrow()
    }
    expect(() => packField({ ...scene, nodes: [coil, coil] })).toThrow()
  })

  it('marks only axis-aligned rectangular sweeps for the low fit-view LOD', () => {
    const scene = fixture()
    const rectangle = [
      [0, 0],
      [3, 0],
      [3, 2],
      [0, 2],
    ]
    const parallelogram = [
      [0, 0],
      [3, 1],
      [2, 3],
      [-1, 2],
    ]
    const sweep = (points: number[][], frame: object = {}) =>
      packField({
        ...scene,
        nodes: [
          {
            ...scene.nodes[0],
            ...frame,
            curves: points.map((point, index) => [
              'line',
              point,
              points[(index + 1) % points.length],
            ]),
          },
        ],
      })
    expect(sweep(rectangle).axisAlignedBox).toBe(true)
    expect(sweep(parallelogram).axisAlignedBox).toBe(false)
    const a = Math.SQRT1_2
    expect(
      sweep(rectangle, { x: [a, a, 0], y: [-a, a, 0] }).axisAlignedBox
    ).toBe(false)
  })

  it('packs ruled disk spans and requires a continuous section frame', () => {
    const a = [
      [0, 0, 0],
      [1, 0, 0],
      [0, 1, 0],
    ]
    const b = [
      [0, 0, 3],
      [0.8, 0, -0.6],
      [0, 1, 0],
    ]
    const c = [
      [2, 0, 5],
      [0.6, 0, -0.8],
      [0, 1, 0],
    ]
    const span = { op: 'ruledDisk', start: a, end: b, stepScale: 0.2 }
    const pack = (changes = {}) =>
      packField({
        ...fixture(),
        nodes: [span, { ...span, start: b, end: c, ...changes }],
      })
    const { data, width } = pack()
    expect(data[15]).toBe(12)
    expect(data[7]).toBe(1)
    expect(data[width * 4 + 7]).toBe(0)
    expect(data[width * 4 + 2]).toBe(3)
    expect(data[width * 4 + 12]).toBe(2)
    for (const changes of [
      { start: a },
      { end: [c[0], c[1], c[1]] },
      { stepScale: 0 },
      { op: 'loft' },
    ])
      expect(() => pack(changes)).toThrow()
    const scene = fixture()
    const base = scene.nodes[0]
    const endSpan = { ...span, start: b, end: c }
    const hybridRows = packField({
      ...scene,
      nodes: [base, { ...base, op: 'union' }, span, endSpan],
    })
    const stride = hybridRows.width * 4
    expect(hybridRows.data[2 * stride + 7]).toBe(1)
    expect(hybridRows.data[3 * stride + 7]).toBe(0)
    expect(() =>
      packField({ ...scene, nodes: [base, span, { ...base, op: 'union' }] })
    ).toThrow()
    expect(() =>
      packField({ ...scene, nodes: [base, { ...base, op: 'subtract' }, span] })
    ).toThrow()
  })

  it('packs a monotone quadratic loft and rejects folded or incomplete rails', () => {
    const scene = fixture()
    const loft = {
      op: 'loft',
      origin: [0, 0, 0],
      x: [1, 0, 0],
      y: [0, 1, 0],
      normal: [0, 0, 1],
      height: 4,
      control: 1,
      stepScale: 0.5,
      rails: [
        [0, 0],
        [1, 0],
        [0, 1],
      ].map(([x, y]) => [
        [x, y],
        [x + 1, y],
        [x, y],
      ]),
    }
    const pack = (changes = {}) =>
      packField({ ...scene, nodes: [{ ...loft, ...changes }] })
    const { data } = pack()
    expect([data[3], data[7], data[11], data[15]]).toEqual([4, 3, 1, 10])
    expect([...data.slice(16, 23)]).toEqual([0, 0, 1, 0, 0, 0, 0.5])
    const cutter = { ...loft, op: 'subtractLoft', height: 3 }
    const shell = packField({
      ...scene,
      nodes: [loft, { ...loft, height: 7 }, cutter],
    })
    const stride = shell.width * 4
    expect(shell.data[31]).toBe(7)
    expect(shell.data[stride + 23]).toBe(4)
    expect(shell.data[2 * stride + 15]).toBe(13)
    expect(shell.data[2 * stride + 23]).toBe(0)
    expect(shell.data[2 * stride + 31]).toBe(3)
    const slot = { ...scene.nodes[0], op: 'subtract' }
    const opened = packField({
      ...scene,
      nodes: [loft, cutter, slot, { ...slot, origin: [2, 0, 0] }],
    })
    expect(opened.data[2 * opened.width * 4 + 11]).toBe(-1)
    expect(opened.data[2 * opened.width * 4 + 7]).toBe(2)
    expect(opened.data[2 * opened.width * 4 + 20]).toBe(2)
    const grooved = packField({
      ...scene,
      nodes: [
        loft,
        { ...loft, height: 7 },
        slot,
        { ...slot, origin: [2, 0, 0] },
      ],
    })
    expect(grooved.data[31]).toBe(7)
    expect(grooved.data[2 * grooved.width * 4 + 11]).toBe(-1)
    expect(grooved.data[2 * grooved.width * 4 + 7]).toBe(2)
    for (const nodes of [
      [loft, { ...slot, op: 'union' }],
      [loft, cutter, slot, { ...slot, op: 'union' }],
    ]) {
      expect(() => packField({ ...scene, nodes })).toThrow(
        'Mixed loft operations'
      )
    }
    expect(() =>
      packField({ ...scene, nodes: [loft, cutter, slot, cutter] })
    ).toThrow('Invalid loft subtraction order')
    expect(() => packField({ ...scene, nodes: [loft, slot, cutter] })).toThrow(
      'Invalid loft subtraction order'
    )
    expect(() => packField({ ...scene, nodes: [cutter] })).toThrow()
    expect(() => packField({ ...scene, nodes: [loft, cutter, loft] })).toThrow()
    const spans = (changes = {}) =>
      packField({ ...scene, nodes: [loft, { ...loft, height: 7, ...changes }] })
    const packed = spans()
    expect(packed.data[packed.width * 4 + 3]).toBe(7)
    for (const changes of [
      { height: 4 },
      { height: 4.5 },
      { control: 1e-60 },
      { control: 2.9999999999 },
      { origin: [1, 1, 1] },
      { rails: [...loft.rails].reverse() },
      { stepScale: 0.25 },
      { op: 'base' },
    ]) {
      expect(() => spans(changes)).toThrow()
    }
    for (const changes of [
      { control: 4 },
      { control: 0 },
      { stepScale: 1.1 },
      { rails: loft.rails.slice(1) },
    ]) {
      expect(() => pack(changes)).toThrow()
    }
  })

  it('packs the annular sweep radii, path and terminal planes', () => {
    const scene = fixture()
    const tube = {
      ...scene.nodes[0],
      op: 'tube',
      outer: 2,
      inner: 1,
      curves: [['line', [0, 0], [4, 0]]],
      caps: [
        [
          [0, 0],
          [-1, 0],
        ],
        [
          [4, 0],
          [1, 0],
        ],
      ],
    }
    const packed = packField({ ...scene, nodes: [tube] })
    expect(packed.tube).toEqual(tube)
    const { data } = packed
    expect([data[3], data[7], data[11], data[15]]).toEqual([2, 1, 1, 9])
    expect([...data.slice(24, 32)]).toEqual([0, 0, -1, 0, 4, 0, 1, 0])
    for (const invalid of [
      { inner: 2 },
      { caps: [] },
      { curves: scene.nodes[0].curves },
      { curves: Array(65).fill(tube.curves[0]) },
    ]) {
      expect(() =>
        packField({ ...scene, nodes: [{ ...tube, ...invalid }] })
      ).toThrow()
    }
  })

  it('retains the signed extent and maps Engine bounds into glTF metres', () => {
    const { data } = packField(fixture())
    expect(data[3]).toBe(-4)
    expect(data.slice(104, 107)).toEqual(new Float32Array([-2, -3, -4]))
    const mesh = fieldMesh(fixture())
    mesh.geometry.computeBoundingBox()
    const box = mesh.geometry.boundingBox
    if (!box) {
      throw Error('Missing proxy bounds')
    }
    expect(box.min.y).toBeCloseTo(-0.0041, 7)
    expect(box.max.z).toBeCloseTo(0.0031, 7)
    const cleanup = vi.fn()
    mesh.material.addEventListener('dispose', cleanup)
    mesh.material.dispose()
    mesh.geometry.dispose()
    expect(cleanup).toHaveBeenCalledOnce()
  })
  it('rejects malformed or unsupported operations before allocation', () => {
    const f = fixture()
    for (const change of [
      { op: 'union' },
      { op: 'intersection' },
      { curves: [['spline']] },
      { x: [1, 1, 0] },
      { origin: [NaN, 0, 0] },
      { length: 0 },
      { curves: [['arc', [0, 0], 1, 0, Math.PI]] },
    ]) {
      expect(() =>
        packField({ ...f, nodes: [{ ...f.nodes[0], ...change }] })
      ).toThrow()
    }
    expect(() =>
      packField({ ...f, nodes: Array(129).fill(f.nodes[0]) })
    ).toThrow()
    expect(() => packField({ ...f, version: 2 })).toThrow()
  })
})

it('groups only consecutive circle cuts with identical frames and signed lengths', () => {
  const s = fixture()
  const cut = { ...s.nodes[0], op: 'subtract' }
  const { data } = packField({
    ...s,
    nodes: [...s.nodes, ...Array(23).fill(cut), { ...cut, length: -5 }, cut],
  })
  expect(data.length).toBe(5 * 112)
  expect(data[112 + 7]).toBe(22)
  expect(data[224 + 7]).toBe(1)
  expect(data[336 + 3]).toBe(-5)
})

it('packs 256 translated circle cuts with a shared axial interval', () => {
  const s = fixture()
  const cut = { ...s.nodes[0], op: 'subtract', curves: [['circle', [0, 0], 1]] }
  const { data, width } = packField({
    ...s,
    nodes: [
      ...s.nodes,
      ...Array.from({ length: 256 }, (_, i) => ({ ...cut, origin: [i, 0, 0] })),
      { ...cut, origin: [0, 0, 1] },
    ],
  })
  const stride = width * 4
  expect(data.length / stride).toBe(14)
  expect(data[12 * stride + 7]).toBe(14)
  expect(data[12 * stride + 16 + 13 * 4]).toBe(13)
  expect(data[13 * stride + 2]).toBe(1)
})

it('packs a full turn with differences, ordered unions or one intersecting sweep', () => {
  const base = fixture()
  const revolution = {
    op: 'revolve',
    origin: [0, 0, 0],
    axis: [0, 0, 1],
    curves: [['circle', [2, 0], 1]],
  }
  const cutter = { ...base.nodes[0], op: 'subtract' }
  const { data, width, turn } = packField({
    ...base,
    nodes: [revolution, cutter],
  })
  expect(turn).toBeUndefined()
  expect(packField({ ...base, nodes: [revolution] }).turn).toEqual(revolution)
  expect(data[15]).toBe(3)
  expect(data[width * 4 + 11]).toBeLessThan(0)
  const mask = { ...cutter, op: 'intersect' }
  const clipped = packField({ ...base, nodes: [revolution, mask] })
  expect(clipped.data[clipped.width * 4 + 11]).toBe(2)
  expect(clipped.turn).toBeUndefined()
  expect(() => packField({ ...base, nodes: [base.nodes[0], mask] })).toThrow()
  expect(() =>
    packField({ ...base, nodes: [revolution, mask, cutter] })
  ).toThrow()
  const addition = { ...cutter, op: 'union' }
  const combined = packField({
    ...base,
    nodes: [revolution, addition, addition],
  })
  expect(combined.turn).toBeUndefined()
  expect(combined.data[combined.width * 4 + 11]).toBe(1)
  expect(combined.data[combined.width * 8 + 11]).toBe(1)
  expect(() =>
    packField({ ...base, nodes: [revolution, addition, cutter] })
  ).toThrow('Invalid revolution')
  expect(() =>
    packField({ ...base, nodes: [revolution, cutter, revolution] })
  ).toThrow('Invalid revolution')
})

it('packs an appended full turn with its own frame and additive Boolean flag', () => {
  const body = fixture()
  const curves = [
    ['line', [0, 0], [2, 0]],
    ['line', [2, 0], [2, 3]],
    ['line', [2, 3], [0, 3]],
  ]
  const root = {
    op: 'revolve',
    axis: [0, 0, 1],
    origin: [0, 0, 0],
    curves,
  }
  const sweep = { ...body.nodes[0], op: 'union' }
  const turn = {
    ...root,
    op: 'unionRevolve',
    origin: [0, 0, -6],
  }
  const pack = (nodes: unknown[]) => packField({ ...body, nodes })
  const { data, width, turn: analyticTurn } = pack([root, sweep, turn])
  const stride = width * 4
  expect(data.length).toBe(3 * stride)
  expect(data.slice(2 * stride, 2 * stride + 16)).toEqual(
    new Float32Array([0, 0, -6, 0, 0, 0, 0, 3, 0, 0, 1, 1, 0, 0, 0, 2])
  )
  expect(data.slice(2 * stride + 24, 2 * stride + 28)).toEqual(
    new Float32Array([2, 0, 2, 3])
  )
  expect(analyticTurn).toBeUndefined()
  expect(() => pack([root, turn, { op: 'rollingTrace' }])).toThrow(
    'Invalid additive revolution order'
  )
  for (const nodes of [
    [turn],
    [body.nodes[0], turn],
    [root, { ...sweep, op: 'subtract' }, turn],
    [root, turn, { ...sweep, op: 'intersect' }],
    [root, sweep, { ...turn, curves: [['circle', [4, 2], 1]] }],
    [root, sweep, { ...turn, curves: [['line', [-1, 0], [0, 1]]] }],
    [root, sweep, { ...turn, curves: [['line', [0, 0], [0, 1]]] }],
  ]) {
    expect(() => pack(nodes)).toThrow()
  }
})

it('packs a posed rim trim after its target and keeps circle cuts on either side separate', () => {
  const base = fixture()
  const cut = { ...base.nodes[0], op: 'subtract' }
  const rim = {
    op: 'rim',
    origin: [1, 2, 3],
    axis: [0, -1, 0],
    major: 1.25,
    radius: 0.25,
  }
  const { data, width } = packField({
    ...base,
    nodes: [...base.nodes, cut, cut, rim, cut],
  })
  const stride = width * 4
  expect(data.length).toBe(4 * stride)
  expect(data[stride + 7]).toBe(2)
  expect(data.slice(2 * stride, 2 * stride + 8)).toEqual(
    new Float32Array([1, 2, 3, 0.25, 0, -1, 0, 1.25])
  )
  expect(data[2 * stride + 15]).toBe(4)
  expect(data[3 * stride + 7]).toBe(1)

  for (const nodes of [
    [rim],
    [...base.nodes, { ...rim, axis: [0, -2, 0] }],
    [...base.nodes, { ...rim, major: rim.radius }],
    [...base.nodes, { ...rim, radius: 0 }],
  ]) {
    expect(() => packField({ ...base, nodes })).toThrow('Invalid rounded rim')
  }
})

it('keeps the full meridian separate from bounds and rejects mixed turns', () => {
  const base = fixture()
  const turn = {
    op: 'revolve',
    axis: [0, 0, 1],
    origin: [0, 0, 0],
    curves: Array.from({ length: 22 }, (_, i) => ['line', [i, 0], [i + 1, 1]]),
  }
  const { data, width } = packField({ ...base, nodes: [turn] })
  expect(width).toBe(50)
  expect(data[15]).toBe(2)
  expect(data.slice(184, 188)).toEqual(new Float32Array([21, 0, 22, 1]))
  expect(data.slice(192, 195)).toEqual(new Float32Array(base.bounds[0]))
  for (const nodes of [
    [turn, turn],
    [{ ...turn, axis: [0, 0, 0] }],
    [{ ...turn, curves: Array(65).fill(turn.curves[0]) }],
  ]) {
    expect(() => packField({ ...base, nodes })).toThrow()
  }
})

it('packs separate bodies into depth-writing proxies with individual IDs and bounds', () => {
  const { body, bounds, nodes } = fixture()
  const scene = packFieldScene({
    version: 2,
    revision: 3,
    bodies: [
      { body, bounds, nodes },
      {
        body: 'other',
        bounds: [
          [8, -3, -4],
          [12, 3, 0],
        ],
        nodes: [{ ...nodes[0], origin: [10, 0, 0] }],
      },
    ],
  })
  expect(scene.bodies.map((part) => part.body)).toEqual(['test', 'other'])
  const root = meshFromPackedFieldScene(scene)
  expect(root).toBeInstanceOf(Group)
  const [first, second] = root.children
  expect(first.userData.implicitBodyId).toBe('test')
  expect(second.userData.implicitBodyId).toBe('other')
  const firstBox = new Box3().setFromObject(first)
  const secondBox = new Box3().setFromObject(second)
  expect(firstBox.max.x).toBeCloseTo(0.0021, 7)
  expect(secondBox.min.x).toBeCloseTo(0.0079, 7)
  const geometry = new Box3().setFromObject(root)
  expect(geometry.min.x).toBeCloseTo(-0.0021, 7)
  expect(geometry.max.x).toBeCloseTo(0.0121, 7)
  for (const mesh of [first, second]) {
    if (
      !(mesh instanceof Mesh) ||
      !(mesh.material instanceof MeshStandardNodeMaterial)
    )
      throw Error('Expected a field proxy')
    expect(mesh.material.depthWrite).toBe(true)
    expect(mesh.material.depthTest).toBe(true)
    expect(mesh.material.depthNode).toBeDefined()
    mesh.material.dispose()
    mesh.geometry.dispose()
  }
})

it('sizes rows from the widest sweep and preserves all curves below the limit', () => {
  const base = fixture()
  const polygon = Array.from({ length: 24 }, (_, i) => [
    Math.cos((2 * Math.PI * i) / 24),
    Math.sin((2 * Math.PI * i) / 24),
  ])
  const curves = polygon.map((a, i) => ['line', a, polygon[(i + 1) % 24]])
  const node = { ...base.nodes[0], curves, op: 'union' }
  const { data, width } = packField({
    ...base,
    nodes: [...base.nodes, node],
  })
  expect(width).toBe(54)
  expect(data.slice(width * 4 + 200, width * 4 + 204)).toEqual(
    new Float32Array([...polygon[23], ...polygon[0]])
  )
  expect(data.slice(width * 4 - 8, width * 4 - 5)).toEqual(
    new Float32Array(base.bounds[0])
  )
  expect(() =>
    packField({
      ...base,
      nodes: [...base.nodes, { ...node, curves: Array(257).fill(curves[0]) }],
    })
  ).toThrow('Invalid field node')
})

function polygonSweep(sides: number) {
  const polygon = Array.from({ length: sides }, (_, i) => {
    const angle = (2 * Math.PI * i) / sides
    return [Math.cos(angle), Math.sin(angle)]
  })
  const curves = polygon.map((start, i) => [
    'line',
    start,
    polygon[(i + 1) % polygon.length],
  ])
  return { polygon, curves }
}

it('packs every segment of a detailed 188-sided extrusion', () => {
  const { bounds, nodes } = fixture()
  const { polygon, curves } = polygonSweep(188)
  const { bodies } = packFieldScene({
    version: 2,
    revision: 1,
    bodies: [{ body: 'detailed', bounds, nodes: [{ ...nodes[0], curves }] }],
  })
  const [packed] = bodies
  if ('prototype' in packed) throw Error('Expected an independent packed sweep')
  expect(packed.width).toBe(382)
  expect(packed.data[7]).toBe(188)
  const lastSegment = 16 + 187 * 8
  expect(packed.data.slice(lastSegment, lastSegment + 4)).toEqual(
    new Float32Array([...polygon[187], ...polygon[0]])
  )
})

it('rejects duplicate, malformed and oversized scenes', () => {
  const { body, bounds, nodes } = fixture()
  const part = { body, bounds, nodes }
  const make = (bodies: unknown[]) => ({ version: 2, revision: 0, bodies })
  expect(() => packFieldScene(make([part, part]))).toThrow(
    'Duplicate field body ID'
  )
  expect(() => packFieldScene(make([part, null]))).toThrow('Invalid field body')
  expect(() =>
    packFieldScene(
      make(
        Array.from({ length: 1025 }, (_, i) => ({ ...part, body: String(i) }))
      )
    )
  ).toThrow('Invalid field scene')
  const fullBody = [
    ...nodes,
    ...Array(127).fill({ ...nodes[0], op: 'subtract' }),
  ]
  expect(() =>
    packFieldScene(
      make(
        Array.from({ length: 9 }, (_, i) => ({
          ...part,
          body: String(i),
          nodes: fullBody,
        }))
      )
    )
  ).toThrow('Field scene row limit exceeded')
})

it('enforces the packed byte budget even within the body and row budgets', () => {
  const { bounds, nodes } = fixture()
  // The single wide row sets the allocation width for all 128 rows.
  const wide = [
    { ...nodes[0], curves: polygonSweep(256).curves },
    ...Array(127).fill({ ...nodes[0], op: 'subtract' }),
  ]
  const scene = (count: number) => ({
    version: 2,
    revision: 0,
    bodies: Array.from({ length: count }, (_, i) => ({
      body: `wide-${i}`,
      bounds,
      nodes: wide,
    })),
  })
  expect(packFieldScene(scene(7)).bodies).toHaveLength(7)
  expect(() => packFieldScene(scene(8))).toThrow(
    'Field scene packed byte limit exceeded'
  )
})

it('reuses one prototype mesh payload across independent rigid instances', () => {
  const { bounds, nodes } = fixture()
  const prototype = { id: 'part', bounds, nodes }
  const model = (body: string, origin: number[]) => ({
    body,
    prototype: 'part',
    bounds: [
      [origin[0] - 3, origin[1] - 2, origin[2] - 4],
      [origin[0] + 3, origin[1] + 2, origin[2]],
    ],
    transform: {
      origin,
      axes: [
        [0, 1, 0],
        [-1, 0, 0],
        [0, 0, 1],
      ],
    },
  })
  const bodies = [model('first', [10, 20, 30]), model('second', [30, 20, 30])]
  const wire = { version: 2, revision: 8, bodies, prototypes: [prototype] }
  const packed = packFieldScene(wire)
  const [partA, partB] = packed.bodies
  if (!('prototype' in partA) || !('prototype' in partB))
    throw Error('Expected references to the same prototype')
  expect(partA.prototype).toBe(partB.prototype)
  const root = meshFromPackedFieldScene(packed)
  const [a, b] = root.children
  if (!(a instanceof Mesh) || !(b instanceof Mesh))
    throw Error('Missing instance mesh')
  expect(a.geometry).toBe(b.geometry)
  expect(a.material).toBe(b.material)
  expect(a.userData.implicitBodyId).toBe('first')
  expect(b.userData.implicitBodyId).toBe('second')
  const box = new Box3().setFromObject(a)
  expect(box.min.x).toBeCloseTo(0.0069, 7)
  expect(box.min.y).toBeCloseTo(0.0259, 7)
  expect(box.max.z).toBeCloseTo(-0.0179, 7)
  const combined = new Box3().setFromObject(root)
  expect(combined.max.x).toBeCloseTo(0.0331, 7)
  expect(() => packFieldScene({ ...wire, prototypes: [] })).toThrow(
    'Invalid field instance'
  )
  expect(() =>
    packFieldScene({
      ...wire,
      bodies: [
        {
          ...bodies[0],
          transform: {
            ...bodies[0].transform,
            axes: [
              [1, 0, 0],
              [0, 1, 0],
              [0, 0, -1],
            ],
          },
        },
      ],
    })
  ).toThrow('Invalid field transform')
  if (a.material instanceof MeshStandardNodeMaterial) a.material.dispose()
  a.geometry.dispose()
})

it('admits only explicitly reflected orthogonal instances', () => {
  const { bounds, nodes } = fixture()
  const reflectedAxes = [
    [1, 0, 0],
    [0, -1, 0],
    [0, 0, 1],
  ]
  const instance = {
    body: 'copy',
    bounds,
    prototype: 'part',
    transform: { axes: reflectedAxes, origin: [0, 0, 0] },
  }
  const pack = (changes: object) =>
    packFieldScene({
      version: 2,
      revision: 1,
      prototypes: [{ id: 'part', bounds, nodes }],
      bodies: [{ ...instance, ...changes }],
    })
  const packed = pack({ reflected: true })
  const [copy] = packed.bodies
  if (!('prototype' in copy)) throw Error('Expected an instance')
  expect(copy.reflected).toBe(true)
  expect(copy.matrix.determinant()).toBe(-1)
  const model = meshFromPackedFieldScene(packed)
  expect(model.userData.implicitBodyId).toBe('copy')
  expect(model.matrix.determinant()).toBe(-1)
  if (model instanceof Mesh) {
    model.geometry.dispose()
    model.material.dispose()
  }
  for (const reflected of [undefined, false, 'true', 1, null]) {
    expect(() => pack({ reflected })).toThrow('Invalid field transform')
  }
  for (const axis of [
    [0, 1, 0],
    [0, -2, 0],
    [0.2, -1, 0],
  ]) {
    expect(() =>
      pack({
        reflected: true,
        transform: {
          ...instance.transform,
          axes: [reflectedAxes[0], axis, reflectedAxes[2]],
        },
      })
    ).toThrow('Invalid field transform')
  }
  expect(() => packField({ ...fixture(), reflected: true })).toThrow()
})

it('keeps all 960 placed owners while sharing one packed prototype and its mesh', () => {
  const { bounds, nodes } = fixture()
  const bodies = Array.from({ length: 960 }, (_, i) => {
    const x = i * 10
    return {
      body: `copy-${i}`,
      prototype: 'shared-sweep',
      bounds: [
        [x - 2, -3, -4],
        [x + 2, 3, 0],
      ],
      transform: {
        origin: [x, 0, 0],
        axes: [
          [1, 0, 0],
          [0, 1, 0],
          [0, 0, 1],
        ],
      },
    }
  })
  const packed = packFieldScene({
    version: 2,
    revision: 1,
    prototypes: [{ id: 'shared-sweep', bounds, nodes }],
    bodies,
  })
  expect(packed.bodies.map(({ body }) => body)).toEqual(
    bodies.map(({ body }) => body)
  )
  const prototypes = new Set(
    packed.bodies.map((body) => {
      if (!('prototype' in body)) throw Error('Expected a packed instance')
      return body.prototype
    })
  )
  expect(prototypes.size).toBe(1)
  const root = meshFromPackedFieldScene(packed)
  const [first] = root.children
  if (!(first instanceof Mesh)) throw Error('Expected a drawable owner')
  try {
    expect(root.children.map((child) => child.userData.implicitBodyId)).toEqual(
      bodies.map(({ body }) => body)
    )
    expect(
      root.children.every(
        (child) =>
          child instanceof Mesh &&
          child.geometry === first.geometry &&
          child.material === first.material
      )
    ).toBe(true)
    expect(new Box3().setFromObject(root).max.x).toBeCloseTo(9.5921, 7)
  } finally {
    first.geometry.dispose()
    if (first.material instanceof MeshStandardNodeMaterial)
      first.material.dispose()
  }
})

it('packs a circular inner boundary in the general profile rows', () => {
  const base = fixture()
  const curves = [
    ['line', [-2, -3], [2, -3]],
    ['line', [2, -3], [2, 3]],
    ['line', [2, 3], [-2, 3]],
    ['line', [-2, 3], [-2, -3]],
    ['circle', [0, 0], 1],
  ]
  const { data } = packField({
    ...base,
    nodes: [{ ...base.nodes[0], curves }],
  })
  expect(data[15]).toBe(0)
  expect(data.slice(52, 55)).toEqual(new Float32Array([0, 0, -1]))
})

it('packs a closed rolling path only after the two cylinder operands', () => {
  const base = fixture()
  const union = { ...base.nodes[0], op: 'union' }
  const wall = { offset: [0, 0, 0], radius: 3, axis: [0, 0, 1], clearance: 5 }
  const rolling = {
    op: 'rollingUnion',
    origin: [1, 2, 3],
    direction: [1, 0, 0],
    radius: 1,
    walls: [wall, { ...wall, axis: [1, 0, 0] }],
    samples: Array.from({ length: 256 }, (_, k) => [
      Math.cos((k * Math.PI) / 128),
      Math.sin((k * Math.PI) / 128),
      0,
    ]),
  }
  const pack = (node: unknown) =>
    packField({ ...base, nodes: [...base.nodes, union, node] })
  const { data, width } = pack(rolling)
  const row = width * 8
  expect(data[row + 15]).toBe(5)
  expect(data[row + 7]).toBe(128)
  expect(data[row + 32]).toBe(1)
  expect(data[row + 32 + 255 * 4]).toBeCloseTo(
    4 * rolling.samples[255][0] - 2 * (rolling.samples[254][0] + 1),
    7
  )
  for (const change of [
    { samples: rolling.samples.slice(1) },
    { walls: [wall] },
    { radius: -1 },
    { direction: [0, 0, 0] },
  ]) {
    expect(() => pack({ ...rolling, ...change })).toThrow(
      'Invalid rolling union'
    )
  }
  expect(() => packField({ ...base, nodes: [...base.nodes, rolling] })).toThrow(
    'Invalid rolling union'
  )
})

it('packs the offset ellipse only after a subtraction and rejects invalid frames', () => {
  const base = fixture()
  const cut = { ...base.nodes[0], op: 'subtract' }
  const bore = {
    op: 'rollingBore',
    origin: [1, 2, 3],
    major: [1, 0, 0],
    normal: [0, 0, 1],
    axis: [0.6, 0, 0.8],
    semiaxes: [5, 4],
    radius: 1,
  }
  const pack = (node: unknown) =>
    packField({ ...base, nodes: [...base.nodes, cut, node] })
  const { data, width } = pack(bore)
  const row = width * 8
  expect([3, 7, 11, 15].map((i) => data[row + i])).toEqual([1, 5, 4, 6])
  for (const change of [
    { radius: 0 },
    { semiaxes: [4, 5] },
    { semiaxes: [2, 1] },
    { normal: [1, 0, 0] },
    { axis: [0, 0, 0] },
  ]) {
    expect(() => pack({ ...bore, ...change })).toThrow('Invalid rolling bore')
  }
  expect(() => packField({ ...base, nodes: [...base.nodes, bore] })).toThrow(
    'Invalid rolling bore'
  )
})

it('packs both angular caps of a circular sector without changing the meridian', () => {
  const sector = {
    op: 'sector',
    axis: [0, 0, 1],
    origin: [0, 0, 0],
    caps: [
      [0, -1, 0],
      [-1, 0, 0],
    ],
    curves: [['circle', [20, 5], 2]],
  }
  const pack = (node: unknown) => packField({ ...fixture(), nodes: [node] })
  const { data } = pack(sector)
  expect(Array.from(data.slice(0, 20))).toEqual([
    0, 0, 0, 1, 0, -1, 0, 1, 0, 0, 1, 0, -1, 0, 0, 3, 20, 5, 2, 1,
  ])
  expect(() =>
    pack({
      ...sector,
      caps: [
        [0, 0, 1],
        [-1, 0, 0],
      ],
    })
  ).toThrow()
  expect(() => pack({ ...sector, caps: [] })).toThrow()
})

it('packs a recessed polygon sector and requires a closed axis-clear meridian', () => {
  const points = [
    [4, 0],
    [9, 0],
    [9, 2],
    [6, 2],
    [6, 4],
    [9, 4],
    [9, 6],
    [4, 6],
  ]
  const curves = points.map((point, i) => [
    'line',
    point,
    points[(i + 1) % points.length],
  ])
  const sector = {
    op: 'sector',
    axis: [0, 0, 1],
    origin: [0, 0, 0],
    caps: [
      [0, -1, 0],
      [-1, 0, 0],
    ],
    curves,
  }
  const pack = (node: unknown) => packField({ ...fixture(), nodes: [node] })
  const packed = pack(sector)
  expect(Array.from(packed.data.slice(3, 16))).toEqual([
    1, 0, -1, 0, 8, 0, 0, 1, 0, -1, 0, 0, 2,
  ])
  expect(Array.from(packed.data.slice(16, 20))).toEqual([4, 0, 9, 0])
  expect(packed.turn).toBeUndefined()
  expect(() => pack({ ...sector, curves: curves.slice(1) })).toThrow()
  expect(() =>
    pack({ ...sector, curves: [['circle', [8, 1], 1], ...curves] })
  ).toThrow()
  const axisTouch = [
    [0, 0],
    [2, 0],
    [1, 1],
  ]
  expect(() =>
    pack({
      ...sector,
      curves: axisTouch.map((point, i) => [
        'line',
        point,
        axisTouch[(i + 1) % axisTouch.length],
      ]),
    })
  ).toThrow()
})

it('packs a countersink as a subtractive turn and rejects invalid use', () => {
  const scene = fixture()
  const [base] = scene.nodes
  const countersink = {
    op: 'subtractRevolve',
    origin: [5, 0, 0],
    axis: [0.6, 0, 0.8],
    curves: [
      ['line', [0, -2], [1.5, -2]],
      ['line', [1.5, -2], [3.5, 0]],
      ['line', [3.5, 0], [0, 0]],
    ],
  }
  const pack = (nodes: unknown[]) => packField({ ...scene, nodes })
  const { data, width } = pack([base, { ...base, op: 'subtract' }, countersink])
  const row = width * 4 * 2
  expect(data.slice(row + 8, row + 12)).toEqual(
    new Float32Array([0.6, 0, 0.8, -1])
  )
  expect(data[row + 15]).toBe(2)
  expect([...data.slice(row + 24, row + 28)]).toEqual([1.5, -2, 3.5, 0])
  expect(() => pack([countersink])).toThrow()
  expect(() => pack([base, countersink, { ...base, op: 'union' }])).toThrow()
  expect(() => pack([base, { ...countersink, axis: [0, 0, 2] }])).toThrow()
  expect(() =>
    pack([
      base,
      {
        ...countersink,
        curves: [...countersink.curves.slice(0, 2), ['line', [0, 0], [0, -2]]],
      },
    ])
  ).toThrow()
})

describe('rolling joins', () => {
  it('packs the three offset planes without overwriting the cap height', () => {
    const source = fixture()
    const corner = {
      op: 'rollingCorner',
      origin: [0, 0, 0],
      radius: 1,
      planes: [
        [[1, 0, 0], 1],
        [[0, 1, 0], 2],
        [[0, 0, 1], -1],
      ],
    }
    const input = { ...source, nodes: [...source.nodes, corner] }
    const { data, width } = packField(input)
    expect([...data.slice(width * 4, width * 4 + 17)]).toEqual([
      0, 0, 0, 1, 1, 0, 0, 1, 0, 1, 0, 2, 0, 0, 1, 7, -1,
    ])
    corner.planes[2] = corner.planes[0]
    expect(() => packField(input)).toThrow('Invalid corner planes')
  })
  it('packs a distinct CSG corner and keeps a later boss union in order', () => {
    const body = fixture()
    const base = body.nodes[0]
    const corner = {
      op: 'csgCorner',
      origin: [3, 4, 5],
      radius: 2,
      planes: [
        [[1, 0, 0], 1],
        [[0.6, 0.8, 0], -2],
        [[0, 0, 1], 3],
      ],
    }
    const boss = { ...base, op: 'union' }
    const pack = (nodes: unknown[]) => packField({ ...body, nodes })
    const { data, width } = pack([base, corner, boss])
    const stride = 4 * width
    expect(data.slice(stride, stride + 17)).toEqual(
      Float32Array.of(3, 4, 5, 2, 1, 0, 0, 1, 0.6, 0.8, 0, -2, 0, 0, 1, 11, 3)
    )
    expect(data.length).toBe(3 * stride)
    expect([data[2 * stride + 11], data[2 * stride + 15]]).toEqual([1, 1])
    expect(() =>
      pack([base, { ...corner, op: 'rollingCorner' }, boss])
    ).toThrow('Invalid rolling corner')
    expect(() => pack([base, boss, corner])).toThrow('Invalid CSG corner')
    expect(() => pack([base, corner, { ...boss, op: 'subtract' }])).toThrow(
      'Invalid CSG corner'
    )
    expect(() => pack([base, { ...corner, radius: 0 }])).toThrow(
      'Invalid CSG corner'
    )
    expect(() =>
      pack([base, { ...corner, planes: corner.planes.slice(0, 2) }])
    ).toThrow('Invalid CSG corner')
  })
  it('keeps trace direction, operation sign and sample pairs together', () => {
    const source = fixture()
    const turn = {
      op: 'revolve',
      origin: [0, 0, 0],
      axis: [1, 0, 0],
      curves: [['line', [1, -2], [2, 2]]],
    }
    const tool = { ...source.nodes[0], op: 'union' }
    const trace = {
      op: 'rollingTrace',
      origin: [0, 0, 0],
      direction: [0, 0, 1],
      axis: [1, 0, 0],
      radius: 1.5,
      toolRadius: 2,
      tool: [0, 0, -4],
      offset: 0.5,
      slope: 0.25,
      samples: [
        [1, 0, 1],
        [1, 1, 1],
        [0, 1, 1],
        [-1, 1, 1],
        [-1, 0, 1],
        [0, -1, 1],
      ],
    }
    const input = { ...source, nodes: [turn, tool, trace] }
    const { data, width } = packField(input)
    expect(data[8 * width + 15]).toBe(8)
    expect(data[8 * width + 7]).toBe(3)
    expect(data[8 * width + 20]).toBe(0.25)
    trace.offset = -0.5
    expect(() => packField(input)).toThrow('Invalid rolling trace')
    tool.op = 'intersect'
    expect(packField(input).data[8 * width + 3]).toBe(-0.5)
    trace.samples.pop()
    expect(() => packField(input)).toThrow('Invalid rolling trace')
  })
})
