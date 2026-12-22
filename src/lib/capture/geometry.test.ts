import { expect, it } from 'vitest'
import { contains, imagePoint, region } from '@src/lib/capture/geometry'

it('maps a backwards drag from a scaled preview to screenshot pixels', () => {
  const bounds = { x: 100, y: 50, width: 400, height: 300 }
  const image = { width: 1600, height: 1200 }
  const start = imagePoint({ x: 301, y: 150 }, bounds, image)
  const end = imagePoint({ x: 60, y: 60 }, bounds, image)
  expect(region(start, end)).toEqual({ x: 0, y: 40, width: 804, height: 360 })
})

it('assigns a shared edge to just one Area', () => {
  const box = { x: 0, y: 0, width: 300, height: 600 }
  const point = { x: 300, y: 24 }
  expect(contains(box, point)).toBe(false)
  expect(contains({ ...box, x: 300 }, point)).toBe(true)
})
