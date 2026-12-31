import { addBuildings } from '@src/lib/playground/buildings'
import { moonGate } from '@src/lib/playground/gate'
import { addGrove } from '@src/lib/playground/grove'
import { clearPath } from '@src/lib/playground/route'
import { canWalk, places } from '@src/lib/playground/world'
import { Scene, Vector3 } from 'three'
import { assert, expect, it, onTestFinished, vi } from 'vitest'

it('leaves Moonvale reachable through the east treeline and returns on clear ground', () => {
  const scene = new Scene()
  const walls = addBuildings(scene)
  addGrove(scene, walls)
  const noop = () => undefined
  const paint = vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
  paint.mockReturnValue({
    createLinearGradient: () => ({ addColorStop: noop }),
    save: noop,
    restore: noop,
    clearRect: noop,
    fillRect: noop,
    beginPath: noop,
    arc: noop,
    lineTo: noop,
    clip: noop,
    translate: noop,
  } as unknown as CanvasRenderingContext2D)
  onTestFinished(() => paint.mockRestore())
  const gate = moonGate(scene)
  assert(gate)
  const { landing, crossed, map } = gate
  const position = scene.getObjectByName('Moonvale portal')?.position
  assert(position)
  const { x, z } = position
  expect(x).toBeGreaterThan(10)
  expect(canWalk(landing.x, landing.z, walls)).toBe(true)
  const porch = { x: 5.5, z: 1.9 }
  expect(clearPath(places.Workshop, porch, walls)).toBe(true)
  expect(clearPath(porch, landing, walls)).toBe(true)
  for (const side of [-0.9, 0, 0.9]) {
    const from = { x: landing.x, z: z + side }
    const beyond = new Vector3(x + 1, 1.65, z + side)
    expect(clearPath(from, beyond, walls)).toBe(true)
    expect(crossed(from.x, from.z, beyond)).toBe(true)
  }
  expect(crossed(landing.x, z, new Vector3(x - 0.1, 1.65, z))).toBe(false)
  expect(crossed(landing.x, z + 1, new Vector3(x + 0.1, 1.65, z + 1))).toBe(
    false
  )
  expect(crossed(x, z, new Vector3(x + 0.5, 1.65, z))).toBe(false)
  expect(crossed(x + 1, z, new Vector3(x - 1, 1.65, z))).toBe(true)
  map.dispose()
})
