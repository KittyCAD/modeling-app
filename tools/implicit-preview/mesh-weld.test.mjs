import assert from 'node:assert/strict'
import test from 'node:test'
import { BufferAttribute, BufferGeometry } from 'three'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { weldMeshPositions } from './mesh-weld.js'

function compare(points) {
  const positions = new Float32Array(points)
  const source = new BufferGeometry()
  source.setAttribute('position', new BufferAttribute(positions, 3))
  const native = mergeVertices(source, 1e-6)
  const result = weldMeshPositions(positions)
  assert.deepEqual(result.index.array, native.index.array)
  assert.deepEqual(
    result.attributes.position.array,
    native.attributes.position.array
  )
  result.computeVertexNormals()
  native.computeVertexNormals()
  assert.deepEqual(
    result.attributes.normal.array,
    native.attributes.normal.array
  )
}

test('welds duplicates, signed tolerance boundaries and large quantized coordinates', () => {
  const points = []
  for (let x = -18; x <= 18; x++) {
    for (let y = -12; y <= 13; y++) {
      for (const delta of [0, 0.49, 0.51, -0.49, -0.51]) {
        points.push((x + delta) / 1e6, (y - delta) / 1e6, ((x * y) % 13) / 1e6)
      }
    }
  }
  points.push(100, -100, 0, 100, -100, 0, 100, -100, 0.001, 0, 0, 0, -1, 1, 0)
  compare(points)
})

test('preserves the index width for more than 65,535 unique positions', () => {
  const points = []
  for (let i = 0; i < 65538; i++) {
    points.push(i / 100000, i / 700000, -(i % 20) / 10000)
  }
  compare(points)
})
