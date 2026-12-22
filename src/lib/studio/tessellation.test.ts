import { exportFaces } from '@src/lib/studio/geometry'
import { refineSolid } from '@src/lib/studio/tessellation'
import {
  CircleGeometry,
  CylinderGeometry,
  Mesh,
  TorusGeometry,
  Vector3,
} from 'three'
import { assert, expect, it } from 'vitest'

const radius = 0.00465
const origin = [0, 0, 0]
const xAxis = [1, 0, 0]

function cylinder() {
  const wall = new Mesh(
    new CylinderGeometry(radius, radius, 0.01, 16, 1, true).toNonIndexed()
  )
  const cap = (side: number) =>
    new Mesh(
      new CircleGeometry(radius, 16)
        .rotateX((-side * Math.PI) / 2)
        .translate(0, side * 0.005, 0)
        .toNonIndexed()
    )
  return new Map<Mesh, unknown>([
    [
      wall,
      {
        type: 'cylinder',
        cylinder: { origin, xAxis, yAxis: [0, 0, -1], radius },
      },
    ],
    [cap(1), { type: 'plane' }],
    [cap(-1), { type: 'plane' }],
  ])
}

function topRim(mesh: Mesh) {
  const points = new Set<string>()
  const position = mesh.geometry.getAttribute('position')
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i)
    const z = position.getZ(i)
    if (position.getY(i) > 0 && Math.abs(Math.hypot(x, z) - radius) < 1e-8) {
      points.add(`${Math.round(x * 1e9)},${Math.round(z * 1e9)}`)
    }
  }
  return points
}

it('refines the cylinder and its flat cap along the same rim without changing the source', () => {
  const sources = cylinder()
  const [original] = sources.keys()
  const before = original.geometry.getAttribute('position').array.slice()
  const result = refineSolid(sources, 50_000)
  assert.isDefined(result)
  const [wall, cap] = result
  expect(topRim(wall).size).toBe(128)
  expect(topRim(cap)).toEqual(topRim(wall))
  expect(wall.material).toBe(original.material)
  expect(original.geometry.getAttribute('position').array).toEqual(before)
})

it('keeps new torus vertices and normals on the analytic tube', () => {
  const majorRadius = 0.0041
  const minorRadius = 0.00055
  const mesh = new Mesh(
    new TorusGeometry(majorRadius, minorRadius, 16, 16).toNonIndexed()
  )
  const torus = { origin, xAxis, yAxis: [0, 1, 0], majorRadius, minorRadius }
  const result = refineSolid(
    new Map([[mesh, { type: 'torus', torus }]]),
    50_000
  )
  assert.isDefined(result)
  const { position, normal } = result[0].geometry.attributes
  expect(position.count).toBeGreaterThan(
    mesh.geometry.getAttribute('position').count
  )
  let error = 0
  for (let i = 0; i < position.count; i++) {
    const p = new Vector3().fromBufferAttribute(position, i)
    const n = new Vector3().fromBufferAttribute(normal, i)
    const center = new Vector3(p.x, p.y, 0).setLength(majorRadius)
    const offset = p.sub(center)
    error = Math.max(
      error,
      Math.abs(offset.length() - minorRadius),
      offset.distanceTo(n.multiplyScalar(minorRadius))
    )
  }
  expect(error).toBeLessThan(1e-8)
})

it('skips the whole solid if refinement exceeds the budget or a face is unsupported', () => {
  const sources = cylinder()
  expect(refineSolid(sources, 64)).toBeUndefined()
  const [, cap] = sources.keys()
  sources.set(cap, { type: 'nurbs' })
  expect(refineSolid(sources, 50_000)).toBeUndefined()
})

it('leaves the engine mesh intact when a surface does not fit the source face', () => {
  const sources = cylinder()
  const [wall] = sources.keys()
  wall.geometry.translate(0.001, 0, 0)
  expect(refineSolid(sources, 50_000)).toBeUndefined()
})

it('repairs incomplete solids independently and keeps complete unsupported geometry', () => {
  const sources = cylinder()
  const [wall, cap, bottom] = sources.keys()
  const material = wall.material
  const other = wall.clone()
  const unsupported = new Map([[wall, { type: 'nurbs' }]])
  const faces = exportFaces([
    { sources, material, detailed: [cap, bottom] },
    { sources: unsupported, material, detailed: [other] },
  ])
  expect(faces).toHaveLength(4)
  expect(topRim(faces[0]).size).toBe(128)
  expect(faces[3]).toBe(other)
  expect(
    exportFaces([{ sources: unsupported, material, detailed: [] }])[0]
  ).toBe(wall)
})
