import { expect, it } from 'vitest'
import { parseDrawing } from '@src/lib/personalPlugins/preview/Drawing'
const polygon = {
  id: 'zone',
  accent: 2,
  loops: [
    [
      [0, 0],
      [2, 0],
      [2, 1],
    ],
  ],
}
const map = { width: 10, height: 10, label: 'Zones', shapes: [polygon] }
it('constructs paths from numbers and discards guest presentation attributes', () => {
  const scene = parseDrawing({
    ...map,
    shapes: [{ ...polygon, fill: 'url(https://example.invalid)', onClick: 1 }],
  })
  if (scene instanceof Error) throw scene
  expect(scene.shapes).toEqual([
    { id: 'zone', accent: 2, selected: false, path: 'M0,0 2,0 2,1 Z' },
  ])
})
it.each([
  { ...map, width: Infinity },
  { ...map, zoom: 50 },
  { ...map, shapes: [polygon, polygon] },
  { ...map, shapes: [{ ...polygon, accent: 'url(x)' }] },
  {
    ...map,
    shapes: [
      {
        ...polygon,
        loops: [
          [
            [0, 0],
            [1, 0],
            [0, '1Z'],
          ],
        ],
      },
    ],
  },
  { ...map, shapes: [{ ...polygon, loops: [Array(8001).fill([0, 1])] }] },
])('rejects malformed or oversized drawing %#', (value) => {
  expect(parseDrawing(value)).toBeInstanceOf(Error)
})
