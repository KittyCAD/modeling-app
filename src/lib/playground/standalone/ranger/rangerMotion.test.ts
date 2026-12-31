import { createHuman } from '@src/lib/playground/standalone/humanoid'
import { motion } from '@src/lib/playground/standalone/ranger/rangerMotion'
import type { Mesh, MeshStandardMaterial, BufferGeometry } from 'three'
import { expect, it } from 'vitest'

it('rests the tail on either side and mirrors the next idle wag without an outfit', () => {
  const human = createHuman()
  const pose = motion(human)
  const tail = human.bones.pelvis.getObjectByName('Tail') as Mesh<
    BufferGeometry,
    MeshStandardMaterial
  >
  const { geometry } = tail
  // Measure the outer edge relative to the pelvis, in millimetres.
  let frame = 0
  function sample(seconds: number, gesture = 'idle', working = false) {
    const edges = []
    for (let i = 0; i < seconds * 30; i++) {
      pose(frame++ / 30, 1 / 30, 0, working, 0, gesture)
      geometry.computeBoundingBox()
      const { min, max } = geometry.boundingBox!
      edges.push(Math.abs(min.x) > max.x ? min.x : max.x)
    }
    return edges
  }
  const span = (edges: number[]) => Math.max(...edges) - Math.min(...edges)
  const wag = sample(4)
  const peak = wag.indexOf(Math.max(...wag))
  expect(span(wag)).toBeLessThan(320)
  expect(span(wag.slice(0, peak + 1))).toBeGreaterThan(200)
  expect(span(wag.slice(peak))).toBeGreaterThan(150)
  const first = sample(5)
  expect(span(first)).toBeLessThan(2)
  sample(6)
  const opposite = sample(3)
  expect(span(opposite)).toBeLessThan(2)
  expect(opposite[0]).toBeCloseTo(-first[0], -1)
  const mirrored = sample(4)
  expect(Math.max(...mirrored)).toBeLessThan(0)
  expect(span(mirrored)).toBeCloseTo(span(wag), -1)

  // A held wave gets its own burst, then settles until the next gesture.
  expect(span(sample(3, 'wave'))).toBeGreaterThan(160)
  expect(span(sample(3, 'wave'))).toBeLessThan(2)
  expect(span(sample(2, 'salute'))).toBeGreaterThan(90)
  sample(2, 'idle', true)
  expect(span(sample(5, 'idle', true))).toBeLessThan(2)
  geometry.dispose()
  tail.material.dispose()
  human.skeleton.dispose()
})
