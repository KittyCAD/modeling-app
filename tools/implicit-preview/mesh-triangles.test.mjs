import assert from 'node:assert/strict'
import test from 'node:test'
import { Vector3 } from 'three'

test('polygonization of a negative-inside sphere faces outward', async () => {
  const gridSize = 12
  const low = [-6, -6, -6]
  const values = new Float32Array((gridSize + 1) ** 3)
  let index = 0
  for (let z = -6; z <= 6; z++) {
    for (let y = -6; y <= 6; y++) {
      for (let x = -6; x <= 6; x++) {
        values[index++] = Math.hypot(x, y, z) - 4.25
      }
    }
  }

  let vertices
  globalThis.self = {
    postMessage: (result) => {
      vertices = result
    },
  }
  try {
    await import('./mesh-comparison-worker.js')
    self.onmessage({
      data: {
        values,
        low,
        step: [1, 1, 1],
        cells: [gridSize, gridSize, gridSize],
      },
    })
  } finally {
    delete globalThis.self
  }

  assert.ok(vertices.length > 0)
  for (let i = 0; i < vertices.length; i += 9) {
    const a = new Vector3().fromArray(vertices, i)
    const b = new Vector3().fromArray(vertices, i + 3)
    const c = new Vector3().fromArray(vertices, i + 6)
    const normal = b.clone().sub(a).cross(c.clone().sub(a))
    assert.ok(normal.dot(a.add(b).add(c)) > 0, `triangle ${i / 9} points inward`)
  }
})
