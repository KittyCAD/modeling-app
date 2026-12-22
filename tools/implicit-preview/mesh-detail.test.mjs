import assert from 'node:assert/strict'
import test from 'node:test'
import { meshDetailPlan } from './mesh-detail.js'
const body = (size) => ({ low: [0, 0, 0], high: [size, size, size] })
test('refines prominent geometry regardless of units or model identity', () => {
  for (const scale of [0.001, 1, 1000]) {
    const parts = [100, 30, 3].map((x) => body(scale * x))
    const plan = meshDetailPlan({ bodies: parts })
    assert.deepEqual(plan.passes, [64, 256])
    assert.deepEqual(parts.map(plan.detailFor(32)), [32, 32, 32])
    assert.deepEqual(parts.map(plan.detailFor(256)), [256, 128, 64])
  }
})
test('uses world bounds and a single target for shared geometry', () => {
  const prototype = body(10)
  const instances = Array.from({ length: 10 }, (_, i) => ({
    prototype,
    bounds: [
      [i, 0, 0],
      [i + 10, 10, 10],
    ],
  }))
  const plan = meshDetailPlan({ bodies: instances })
  assert.deepEqual(plan.passes, [64, 128])
  assert.equal(plan.detailFor(128)(prototype), 128)
  instances[9].bounds = [
    [990, 0, 0],
    [1000, 10, 10],
  ]
  assert.deepEqual(meshDetailPlan({ bodies: instances }).passes, [64])
})
test('preserves the thin sweep fallback at coarse detail', () => {
  const tube = { ...body(155), tube: {}, wallThickness: 0.5 }
  const plan = meshDetailPlan({ bodies: [tube] })
  assert.equal(plan.detailFor(32)(tube), 256)
})

test('limits tiny solid sweeps to fit-view detail in a large scene', () => {
  const prototype = { ...body(3), axisAlignedBox: true }
  const bodies = Array.from({ length: 960 }, (_, i) => ({
    prototype,
    bounds: [
      [(i % 32) * 6, Math.floor(i / 32) * 6, 0],
      [(i % 32) * 6 + 3, Math.floor(i / 32) * 6 + 3, 3],
    ],
  }))
  const plan = meshDetailPlan({ bodies })
  assert.equal(plan.detailFor(32)(prototype), 8)
  assert.deepEqual(plan.passes, [])

  const complex = body(3)
  const mixedPlan = meshDetailPlan({ bodies: [...bodies, complex] })
  assert.equal(mixedPlan.detailFor(64)(complex), 64)
  assert.deepEqual(mixedPlan.passes, [64])
})
