import { buildBVH } from '@src/lib/studio/bvh'
import { AdditiveBlending, Color, Mesh, PlaneGeometry, Texture } from 'three'
import {
  MeshPhysicalNodeMaterial,
  MeshStandardNodeMaterial,
} from 'three/webgpu'
import { expect, it } from 'vitest'

it('packs indexed geometry, mirrored winding, normals and a linear PBR finish', () => {
  const mesh = new Mesh(
    new PlaneGeometry(2, 2),
    new MeshStandardNodeMaterial({
      color: new Color(0.5, 1, 0),
      roughness: 0.25,
      metalness: 0.75,
    })
  )
  mesh.matrix.set(-2, 0, 0, 10, 0, 0, -1, 2, 0, 1, 0, 3, 0, 0, 0, 1)
  const { nodes, triangles, materials, minY, span } = buildBVH([mesh], 192)!
  expect([minY, span]).toEqual([2, 4])
  expect([nodes[3], nodes[7]]).toEqual([0, 2])
  expect([...triangles.slice(0, 12)]).toEqual([
    12, 2, 4, 0, -4, 0, 0, 0, 0, 0, -2, 0,
  ])
  expect([...triangles.slice(12, 15)]).toEqual([0, -1, 0])
  expect([...materials]).toEqual([0.5, 1, 0, 1, 0.25, 0.75, 0, 0])
})

it('packs tinted transparent faces alongside opaque finishes without changing either', () => {
  const plane = new PlaneGeometry()
  const glass = new MeshStandardNodeMaterial({
    color: new Color(0.125, 0.25, 0.5),
    opacity: 0.375,
    transparent: true,
    metalness: 0,
    roughness: 0.125,
  })
  const solid = new MeshStandardNodeMaterial({ metalness: 1, roughness: 0.5 })
  const { materials } = buildBVH(
    [new Mesh(plane, glass), new Mesh(plane, solid)],
    4096
  )!
  expect([...materials.slice(0, 6)]).toEqual([
    0.125, 0.25, 0.5, 0.375, 0.125, 0,
  ])
  expect([...materials.slice(8, 14)]).toEqual([1, 1, 1, 1, 0.5, 1])
})

it('keeps every triangle and its finish inside the correct leaf after reordering', () => {
  const plane = new PlaneGeometry(2, 2).toNonIndexed()
  const offsets = [6, 3, 7, 0, 2, 4, 5, 1]
  const meshes = offsets.map((x) => {
    const mesh = new Mesh(plane, new MeshStandardNodeMaterial())
    mesh.matrix.makeTranslation(4 * x, 0, 0)
    return mesh
  })
  const { nodes, triangles } = buildBVH(meshes, 4096)!
  expect(nodes[7]).toBe(0)
  const seen = Array<number>(meshes.length).fill(0)
  function visit(node: number) {
    const first = nodes[node * 8 + 3]
    const count = nodes[node * 8 + 7]
    if (!count) {
      visit(first)
      visit(first + 1)
      return
    }
    for (let i = first; i < first + count; i++) {
      const x = triangles[i * 24]
      const id = triangles[i * 24 + 3]
      expect(x).toBe(offsets[id] * 4 - 1)
      expect(nodes[node * 8]).toBeLessThanOrEqual(x)
      expect(nodes[node * 8 + 4]).toBeGreaterThanOrEqual(x + 2)
      seen[id]++
    }
  }
  visit(0)
  expect(seen).toEqual(Array(meshes.length).fill(2))
})

it('declines the entire model if it exceeds the storage limit or has unsupported faces', () => {
  const plane = new PlaneGeometry()
  const solid = new Mesh(plane, new MeshStandardNodeMaterial())
  expect(buildBVH([solid], 191)).toBeUndefined()
  for (const finish of [
    new MeshStandardNodeMaterial({ opacity: 0.5 }),
    new MeshStandardNodeMaterial({ transparent: true, opacity: NaN }),
    new MeshStandardNodeMaterial({ transparent: true, alphaTest: 0.25 }),
    new MeshStandardNodeMaterial({
      transparent: true,
      blending: AdditiveBlending,
    }),
    new MeshStandardNodeMaterial({ roughnessMap: new Texture() }),
    new MeshPhysicalNodeMaterial({ transmission: 1 }),
  ]) {
    const other = new Mesh(plane, finish)
    expect(buildBVH([solid, other], 4096)).toBeUndefined()
  }
  plane.addGroup(0, 3, 0)
  expect(buildBVH([solid], 4096)).toBeUndefined()
})
