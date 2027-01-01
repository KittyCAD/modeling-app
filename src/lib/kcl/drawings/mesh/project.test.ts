import { expect, it } from 'vitest'
import { project } from '@src/lib/kcl/drawings/mesh/project'
import type { Model } from '@src/lib/kcl/drawings/mesh/model'
import { BoxGeometry, CylinderGeometry, type BufferGeometry } from 'three'

function model(geometry: BufferGeometry): Model {
  const points = new Float64Array(geometry.getAttribute('position').array)
  const indices = new Uint32Array(geometry.index?.array ?? [])
  return {
    span: 5,
    name: 'sample',
    triangles: indices.length / 3,
    parts: [{ points, indices }],
  }
}

it('keeps the outline at the tangent of a round body', () => {
  const cylinder = model(new CylinderGeometry(1, 1, 2, 32))
  const d = project(cylinder, {
    direction: 'Front',
    angle: 28,
    cut: null,
    shade: false,
  })
  expect(d.width).toBeCloseTo(2)
  expect(d.visible).toMatch(/M1 (-?1)L1 -?1/)
  expect(d.visible).toMatch(/M-1 (-?1)L-1 -?1/)
})

it('removes triangle diagonals and closes the section through a box', () => {
  const box = model(new BoxGeometry(4, 2, 3))
  const d = project(box, {
    direction: 'Right',
    angle: 28,
    cut: 50,
    shade: false,
  })
  expect(d.caps).toHaveLength(1)
  expect(d.caps[0]).toMatch(/Z$/)
  expect(d.width).toBe(3)
  expect(d.height).toBe(2)
  expect(d.visible.match(/M/g)).toHaveLength(4)
})

it('splits a projected edge where a nearer body covers only its middle', () => {
  const wide = model(new BoxGeometry(4, 1, 1))
  const near = model(new BoxGeometry(2, 2, 1).translate(0, 0, 2))
  wide.parts.push(...near.parts)
  const d = project(wide, {
    direction: 'Front',
    angle: 28,
    cut: null,
    shade: false,
  })
  expect(d.hidden).toMatch(/M-?1 0.5L-?1 0.5/)
  expect(d.visible).not.toMatch(/M-?2 0.5L-?2 0.5/)
})
