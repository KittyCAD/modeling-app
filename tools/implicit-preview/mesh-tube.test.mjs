import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Vector3 } from 'three'
import { tubeGeometry } from './mesh-tube.js'

const tube = {
  op: 'tube',
  origin: [10, 20, 30],
  x: [0, 1, 0],
  y: [0, 0, 1],
  normal: [1, 0, 0],
  outer: 3,
  inner: 2.75,
  caps: [
    [
      [0, 0],
      [-1, 0],
    ],
    [
      [11, 5],
      [0, 1],
    ],
  ],
  curves: [
    ['line', [0, 0], [6.000025, 0]],
    ['arc', [6, 5], 5, -Math.PI / 2, Math.PI / 2],
  ],
}

function assertMesh(geometry) {
  assert.ok(geometry)
  const positions = geometry.getAttribute('position')
  const normals = geometry.getAttribute('normal')
  const triangles = geometry.getIndex().array
  const vertices = []
  const edges = new Map()
  for (let i = 0; i < positions.count; i++) {
    const point = new Vector3().fromBufferAttribute(positions, i)
    const normal = new Vector3().fromBufferAttribute(normals, i)
    assert.ok(Math.abs(normal.length() - 1) < 1e-6)
    vertices.push({ point, normal, key: point.toArray().join(',') })
  }
  for (let i = 0; i < triangles.length; i += 3) {
    const a = vertices[triangles[i]]
    const b = vertices[triangles[i + 1]]
    const c = vertices[triangles[i + 2]]
    const face = b.point
      .clone()
      .sub(a.point)
      .cross(c.point.clone().sub(a.point))
    assert.ok(face.lengthSq() > 0, 'triangle has area')
    const meanNormal = a.normal.clone().add(b.normal).add(c.normal)
    assert.ok(face.dot(meanNormal) > 0, 'winding agrees with normals')
    for (const [from, to] of [
      [a, b],
      [b, c],
      [c, a],
    ]) {
      const ordered = from.key < to.key
      const key = ordered ? `${from.key}|${to.key}` : `${to.key}|${from.key}`
      const counts = edges.get(key) ?? [0, 0]
      counts[Number(ordered)]++
      edges.set(key, counts)
    }
  }
  for (const counts of edges.values()) {
    assert.deepEqual(counts, [1, 1], 'welded edge has two opposite faces')
  }
  return vertices
}

function assertCap(vertices, center, outward, inner, outer) {
  const rim = vertices.filter(
    ({ point, normal }) =>
      normal.equals(outward) &&
      Math.abs(point.clone().sub(center).dot(outward)) < 1e-6
  )
  assert.equal(rim.length, inner === 0 ? 33 : 64)
  const radii = new Set()
  for (const { point, key } of rim) {
    const offset = point.clone().sub(center)
    radii.add(Math.round(offset.length() * 100) / 100)
    if (offset.length() > 0) {
      assert.ok(
        vertices.some(
          (vertex) =>
            vertex.key === key && Math.abs(vertex.normal.dot(outward)) < 1e-6
        ),
        'cap has a coincident side vertex with its own radial normal'
      )
    }
  }
  assert.deepEqual(
    [...radii].sort((a, b) => a - b),
    [inner, outer]
  )
}

test('watertight bent annulus with flat caps, hard rims, and engine coordinates', () => {
  const low = tubeGeometry(tube, 32)
  const vertices = assertMesh(low)
  assertCap(vertices, new Vector3(10, 20, 30), new Vector3(0, -1, 0), 2.75, 3)
  assertCap(vertices, new Vector3(10, 31, 35), new Vector3(0, 0, 1), 2.75, 3)
  const medium = tubeGeometry(tube, 64)
  const high = tubeGeometry(tube, 256)
  assert.ok(low.index.count < medium.index.count)
  assert.ok(medium.index.count < high.index.count)
})

test('solid tube with negative arc sweep and reflected frame', () => {
  const geometry = tubeGeometry(
    {
      ...tube,
      inner: 0,
      normal: [-1, 0, 0],
      caps: [
        [
          [0, 0],
          [-1, 0],
        ],
        [
          [11, -5],
          [0, -1],
        ],
      ],
      curves: [
        ['line', [0, 0], [6, 0]],
        ['arc', [6, -5], 5, Math.PI / 2, -Math.PI / 4],
        ['arc', [6, -5], 5, Math.PI / 4, -Math.PI / 4],
      ],
    },
    32
  )
  const vertices = assertMesh(geometry)
  assertCap(vertices, new Vector3(10, 20, 30), new Vector3(0, -1, 0), 0, 3)
  assertCap(vertices, new Vector3(10, 31, 25), new Vector3(0, 0, -1), 0, 3)
})

test('unsupported curves and non-tangent joins fall back', () => {
  assert.equal(
    tubeGeometry({ ...tube, curves: [['circle', [0, 0], 5]] }, 32),
    null
  )
  assert.equal(
    tubeGeometry(
      {
        ...tube,
        curves: [
          ['line', [0, 0], [6, 0]],
          ['line', [6, 0], [6, 5]],
        ],
      },
      32
    ),
    null
  )
})
