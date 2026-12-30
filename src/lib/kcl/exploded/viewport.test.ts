import { expect, it } from 'vitest'
import { assemblyPixelRatio } from '@src/lib/kcl/exploded/viewport'

it('keeps ordinary Areas sharp and bounds large render targets during resize', () => {
  expect(assemblyPixelRatio(1987, 1198, 2, 8192)).toBe(2)
  expect(assemblyPixelRatio(800, 600, 1, 8192)).toBe(1)
  const scale = assemblyPixelRatio(3974, 4792, 2, 8192)
  expect(4792 * scale).toBeLessThanOrEqual(8192)
  expect(3974 * 4792 * scale ** 2).toBeLessThanOrEqual(4096 ** 2)
  expect(assemblyPixelRatio(5000, 300, 2, 8192)).toBe(8192 / 5000)
  expect(assemblyPixelRatio(300, 5000, 2, 4096)).toBe(4096 / 5000)
})
