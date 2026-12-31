import { createKeeper } from '@src/lib/playground/standalone/hubKeeper'
import {
  Box3,
  Mesh,
  MeshBasicMaterial,
  type MeshStandardMaterial,
  Scene,
  type SkinnedMesh,
  Triangle,
  Vector3,
} from 'three'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    createRadialGradient: () => ({ addColorStop: vi.fn() }),
    translate: vi.fn(),
    fillRect: vi.fn(),
    rotate: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(),
  } as unknown as CanvasRenderingContext2D)
})
afterEach(() => vi.restoreAllMocks())

it('keeps the ranger face and skeleton when ZK changes into workwear', () => {
  const ranger = createKeeper(new Scene())
  const scene = new Scene()
  const worker = createKeeper(scene, 'workwear')
  expect(scene.getObjectsByProperty('name', 'Zookeeper')).toEqual([worker.root])
  expect(ranger.h.bones.head.getObjectByName('Ranger hat')).toBeDefined()
  expect(worker.h.bones.head.getObjectByName('Hard hat')).toBeDefined()
  expect(worker.root.getObjectByName('Ranger hat')).toBeUndefined()
  for (const keeper of [ranger, worker])
    expect(keeper.h.bones.head.getObjectByName('Zoo hat badge')).toBeDefined()
  const scarf = 'Scarf and satchel strap'
  expect(ranger.root.getObjectByName(scarf)).toBeDefined()
  expect(worker.root.getObjectByName(scarf)).toBeUndefined()
  expect(worker.root.getObjectByName('Workshirt collar')).toBeDefined()
  expect(worker.root.getObjectByName('Tool belt')).toBeDefined()
  expect(worker.face.geometry.attributes.position.array).toEqual(
    ranger.face.geometry.attributes.position.array
  )
  const suit = worker.root.getObjectByName('Denim coveralls') as SkinnedMesh
  expect(suit.skeleton).toBe(worker.face.skeleton)
  expect(suit.skeleton).toBe(worker.h.skeleton)
  expect(suit.skeleton).not.toBe(ranger.h.skeleton)
  worker.dispose()
  ranger.dispose()
})

it('keeps the work belt out of both resting forearms', () => {
  const worker = createKeeper(new Scene(), 'workwear')
  const belt = worker.root.getObjectByName('Tool belt') as Mesh
  const { geometry } = belt
  geometry.computeBoundingBox()
  const { min, max } = geometry.boundingBox!
  const player = new Vector3(0, 1.58, 3)
  const arms = [new Box3(), new Box3()]
  const point = new Vector3()
  // The skin mesh includes the exposed arms. Bound their idle movement
  // across the full height of the equipment in the belt's own frame.
  const skin = worker.face
  const vertices = new Set(skin.geometry.index!.array)
  for (const t of [0, 1.5, 3, 4.5, 6]) {
    worker.animate(t, 1 / 30, player, false, false, 0)
    worker.root.updateMatrixWorld(true)
    const toBelt = belt.matrixWorld.clone().invert().multiply(skin.matrixWorld)
    for (const i of vertices) {
      skin.getVertexPosition(i, point).applyMatrix4(toBelt)
      if (point.y >= min.y && point.y <= max.y)
        arms[point.x < 0 ? 0 : 1].expandByPoint(point)
    }
  }
  const triangle = new Triangle()
  const indices = geometry.index!.array
  for (const arm of arms) {
    expect(arm.isEmpty()).toBe(false)
    for (let i = 0; i < indices.length; i += 3) {
      triangle.setFromAttributeAndIndices(
        geometry.attributes.position,
        indices[i],
        indices[i + 1],
        indices[i + 2]
      )
      if (arm.intersectsTriangle(triangle))
        throw new Error('Tool belt overlaps a forearm')
    }
  }
  worker.dispose()
})

it('carries a live haircut into a fresh uniform while keeping both rigs independent', () => {
  const ranger = createKeeper(new Scene())
  const hat = ranger.root.getObjectByName('Ranger hat')
  const hair = () => ranger.root.getObjectByName('Hair') as Mesh
  const original = hair().geometry.attributes.color
  const braids = ranger.root.getObjectByName('Braids') as SkinnedMesh
  const release = vi.spyOn(braids.geometry, 'dispose')
  const profile = { hairStyle: 'bob', hairColor: '#185fc4' } as const
  ranger.setAppearance(profile)
  const bob = hair()
  const color = bob.geometry.attributes.color
  expect(color.getZ(0)).toBeGreaterThan(color.getX(0))
  expect(ranger.root.getObjectByName('Braids')).toBeUndefined()
  expect(release).toHaveBeenCalledTimes(1)
  expect(ranger.root.getObjectByName('Ranger hat')).toBe(hat)
  ranger.setAppearance({ ...profile })
  expect(hair()).toBe(bob)

  const worker = createKeeper(new Scene(), 'workwear', profile)
  const helmet = worker.root.getObjectByName('Hard hat')
  const other = worker.root.getObjectByName('Hair') as Mesh
  expect(other.geometry.uuid).not.toBe(bob.geometry.uuid)
  expect(other.geometry.attributes.color.getZ(0)).toBe(color.getZ(0))
  expect(other.geometry.attributes.position.count).toBe(
    bob.geometry.attributes.position.count
  )
  worker.setAppearance({ ...profile, hairStyle: 'ponytail' })
  const ponytail = worker.root.getObjectByName('Ponytail') as SkinnedMesh
  expect(ponytail.skeleton).toBe(worker.h.skeleton)
  expect(worker.root.getObjectByName('Hard hat')).toBe(helmet)
  expect(hair()).toBe(bob)
  const releaseTail = vi.spyOn(
    ponytail.material as MeshStandardMaterial,
    'dispose'
  )
  worker.dispose()
  worker.setAppearance({})
  expect(worker.root.getObjectByName('Hair')).toBeUndefined()
  expect(releaseTail).toHaveBeenCalledTimes(1)

  ranger.setAppearance({})
  expect(hair().geometry.attributes.color.getX(0)).toBe(original.getX(0))
  expect(ranger.root.getObjectByName('Braids')).toBeDefined()
  ranger.dispose()
  expect(release).toHaveBeenCalledTimes(1)
})

it('waves, walks in the direction of travel and honors the hub floor height', () => {
  const keeper = createKeeper(new Scene(), 'workwear')
  const { bones } = keeper.h
  const player = new Vector3(0, 1.6, 2)
  const step = (i: number, moving = false) =>
    keeper.animate(i / 30, 1 / 30, player, moving, false, 0.25, 'wave')
  for (let i = 0; i < 20; i++) step(i)
  expect(bones.hand_r.getWorldPosition(new Vector3()).y).toBeGreaterThan(1.65)
  expect(keeper.face.morphTargetInfluences?.[1]).toBeGreaterThan(0.4)
  const thigh = bones.thigh_l.quaternion.clone()
  for (let i = 20; i < 35; i++) {
    keeper.root.position.x += 0.04
    step(i, true)
  }
  expect(keeper.h.root.position.y).toBe(0.25)
  expect(keeper.h.root.rotation.y).toBeCloseTo(Math.PI / 2, 1)
  expect(bones.thigh_l.quaternion.angleTo(thigh)).toBeGreaterThan(0.05)
  expect(keeper.face.morphTargetInfluences?.[1]).toBeLessThan(0.1)
  keeper.dispose()
})

it('brings both hands up for a tilted salute and relaxes on release', () => {
  const keeper = createKeeper(new Scene())
  const { hand_l, hand_r, head } = keeper.h.bones
  const player = new Vector3(0, 1.6, 2)
  const wrist = (hand: typeof hand_l) => hand.getWorldPosition(new Vector3())
  const step = (i: number, action: string) =>
    keeper.animate(i / 30, 1 / 30, player, false, false, 0, action)
  for (let i = 0; i < 25; i++) step(i, 'salute')
  const face = head.getWorldPosition(new Vector3())
  expect(head.rotation.z).toBeGreaterThan(0.1)
  expect(wrist(hand_l).y).toBeGreaterThan(face.y + 0.1)
  expect(wrist(hand_r).y).toBeGreaterThan(face.y - 0.1)
  for (const hand of [hand_l, hand_r])
    expect(wrist(hand).z).toBeGreaterThan(face.z)
  expect(keeper.face.morphTargetInfluences?.[1]).toBeGreaterThan(0.65)
  step(25, 'idle')
  expect(wrist(hand_l).y).toBeGreaterThan(face.y)
  for (let i = 26; i < 50; i++) step(i, 'idle')
  for (const hand of [hand_l, hand_r]) expect(wrist(hand).y).toBeLessThan(1.05)
  expect(keeper.face.morphTargetInfluences?.[1]).toBeLessThan(0.1)
  keeper.dispose()
})

it('releases only its own rig and leaves props and the next outfit usable', () => {
  const scene = new Scene()
  const old = createKeeper(scene)
  const next = createKeeper(scene, 'workwear')
  const prop = new Mesh(undefined, new MeshBasicMaterial())
  old.h.bones.hand_r.add(prop)
  const cloth = (node: Mesh) => (node.material as MeshStandardMaterial).map!
  const oldMap = cloth(old.root.getObjectByName('garment') as Mesh)
  const newMap = cloth(next.root.getObjectByName('Denim coveralls') as Mesh)
  oldMap.offset.x = 1
  expect(newMap.offset.x).toBe(0)
  const oldResources = [
    oldMap,
    old.face.geometry,
    old.h.skeleton,
    old.shadow.material,
  ]
  const kept = [
    newMap,
    next.face.geometry,
    next.h.skeleton,
    prop.geometry,
    prop.material,
  ]
  const watch = (item: { dispose: () => void }) => vi.spyOn(item, 'dispose')
  const released = oldResources.map(watch)
  const retained = kept.map(watch)
  old.dispose()
  old.dispose()
  for (const spy of released) expect(spy).toHaveBeenCalledTimes(1)
  for (const spy of retained) expect(spy).not.toHaveBeenCalled()
  expect(scene.getObjectByName('Zookeeper')).toBe(next.root)
  next.animate(1, 0.05, new Vector3(1, 1.6, 2), false, false, 0)
  next.dispose()
  expect(scene.children).toHaveLength(0)
})
