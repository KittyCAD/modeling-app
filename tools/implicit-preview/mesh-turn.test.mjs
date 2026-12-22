import assert from 'node:assert/strict'
import test from 'node:test'
import { Vector3 } from 'three'
import { turnGeometry } from './mesh-turn.js'

const axis = [0, 1, 0]
const origin = [3, 4, 5]
const pts = [
  [2, 0],
  [4, 0],
  [4, 3],
  [2, 3],
]
const path = (points) =>
  points.map((start, i) => ['line', start, points[(i + 1) % points.length]])

function verifyFaces(geometry) {
  const { position, normal } = geometry.attributes
  const indices = geometry.index.array
  let volume = 0
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = Array.from(indices.subarray(i, i + 3), (id) =>
      new Vector3().fromBufferAttribute(position, id)
    )
    const n = new Vector3().fromBufferAttribute(normal, indices[i])
    const geometric = b.clone().sub(a).cross(c.clone().sub(a))
    assert.ok(
      geometric.dot(n) > 0,
      'triangle winding agrees with outward normal'
    )
    volume += (a.dot(b.cross(c)) * 1e9) / 6
  }
  return volume
}

test('direct turn retains the inner wall, hard caps and outward normals after reversing the meridian', () => {
  for (const points of [pts, [...pts].reverse()]) {
    const geometry = turnGeometry({ axis, origin, curves: path(points) }, 128)
    const expected = Math.PI * (4 ** 2 - 2 ** 2) * 3
    assert.ok(Math.abs(verifyFaces(geometry) - expected) / expected < 0.0002)
  }
})

test('a circular meridian has continuous analytic normals and the expected torus volume', () => {
  const geometry = turnGeometry(
    { axis: [0.6, 0, 0.8], origin, curves: [['circle', [15, 0], 5]] },
    256
  )
  const expected = 2 * Math.PI ** 2 * 15 * 5 ** 2
  assert.ok(Math.abs(verifyFaces(geometry) - expected) / expected < 0.006)
})

test('axis contact and disconnected curves retain the existing field mesher', () => {
  assert.equal(
    turnGeometry({ axis, origin, curves: [['circle', [4, 0], 4]] }, 64),
    null
  )
  const curves = path(pts).slice(0, -1)
  assert.equal(turnGeometry({ axis, origin, curves }, 64), null)
  // The arc reaches radius zero between its sampled endpoints.
  assert.equal(
    turnGeometry({ axis, origin, curves: [['arc', [4, 0], 4, 2.8, 0.7]] }, 64),
    null
  )
})
