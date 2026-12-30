import { createHuman } from '@src/lib/playground/standalone/humanoid'
import { MeshBasicMaterial, Vector3 } from 'three'
import { expect, it } from 'vitest'

it.each(['body', 'garment'] as const)(
  'normalizes every %s vertex and bends the left leg independently',
  (kind) => {
    const human = createHuman()
    const mesh = human.surface(kind, new MeshBasicMaterial())
    const { position, skinWeight } = mesh.geometry.attributes
    let maxError = 0
    let left = -1
    let right = -1
    for (let i = 0; i < position.count; i++) {
      const sum =
        skinWeight.getX(i) +
        skinWeight.getY(i) +
        skinWeight.getZ(i) +
        skinWeight.getW(i)
      maxError = Math.max(maxError, Math.abs(sum - 1))
      if (position.getY(i) >= 0.025) continue
      if (left < 0 && position.getX(i) > 0) left = i
      if (right < 0 && position.getX(i) < 0) right = i
    }
    expect(maxError).toBeLessThan(1e-6)
    expect(Math.min(left, right)).toBeGreaterThanOrEqual(0)

    const vertex = (i: number) => mesh.getVertexPosition(i, new Vector3())
    const foot = new Vector3().fromBufferAttribute(position, left)
    const other = vertex(right)
    expect(vertex(left).distanceTo(foot)).toBeLessThan(1e-6)
    const hip = human.pivots.thigh_l
    human.bones.thigh_l.rotation.x = -0.6
    human.root.updateMatrixWorld(true)
    foot.sub(hip).applyQuaternion(human.bones.thigh_l.quaternion).add(hip)
    expect(vertex(left).distanceTo(foot)).toBeLessThan(1e-6)
    expect(vertex(right).distanceTo(other)).toBeLessThan(1e-6)
  }
)

it('cuts faces in rest space, groups by material and edits the fitted surface', () => {
  const human = createHuman()
  const materials = [new MeshBasicMaterial(), new MeshBasicMaterial()]
  const slots: number[][] = [[], []]
  const { geometry } = human.surface('garment', materials, {
    pick(center, a, b, c) {
      if (center.y < 0.15) return -1
      const slot = center.y > 1 ? 1 : 0
      slots[slot].push(a, b, c)
      return slot
    },
    edit(p) {
      p.x += 0.01
    },
  })
  const original = human.surface('garment', materials).geometry
  const [lower, upper] = slots.map((slot) => slot.length)
  expect(Math.min(lower, upper)).toBeGreaterThan(0)
  expect(lower + upper).toBeLessThan(original.index?.count ?? 0)
  expect(geometry.groups).toEqual([
    { start: 0, count: lower, materialIndex: 0 },
    { start: lower, count: upper, materialIndex: 1 },
  ])
  expect(Array.from(geometry.index?.array ?? [])).toEqual(slots.flat())
  expect(geometry.attributes.position.getX(0)).toBeCloseTo(
    original.attributes.position.getX(0) + 0.01,
    6
  )
})

it('attaches a hat at its rest landmark and isolates each character’s pose', () => {
  const actor = createHuman()
  const other = createHuman()
  const hat = actor.anchor('head')
  const rest = actor.marks.hat.clone()
  expect(hat.localToWorld(rest.clone()).distanceTo(rest)).toBeLessThan(1e-6)

  actor.bones.head.rotation.y = 1
  actor.root.position.x = 2
  const pivot = actor.pivots.head
  const expected = rest
    .clone()
    .sub(pivot)
    .applyQuaternion(actor.bones.head.quaternion)
    .add(pivot)
    .add(actor.root.position)
  expect(hat.localToWorld(rest.clone()).distanceTo(expected)).toBeLessThan(1e-6)
  const secondHat = other.anchor('head')
  expect(secondHat.localToWorld(rest.clone()).distanceTo(rest)).toBeLessThan(
    1e-6
  )
})
