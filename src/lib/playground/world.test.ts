import { Scene } from 'three'
import { expect, it, onTestFinished, vi } from 'vitest'
import { addBuildings } from '@src/lib/playground/buildings'
import { route, clearPath } from '@src/lib/playground/route'
import { workbench } from '@src/lib/playground/workbench'
import {
  canWalk,
  groundHeight,
  locationName,
  placeLabel,
  places,
  start,
} from '@src/lib/playground/world'

it('keeps the saved Workshop destination and identifies it as KCL Workshop', () => {
  expect(placeLabel('Workshop')).toBe('KCL Workshop')
  expect(locationName(places.Workshop.x, -1)).toBe(placeLabel('Workshop'))
  expect(placeLabel('Dock')).toBe('Dock')
})

it('grounds the camera and character at the porch, doorways, rug and pier', () => {
  expect(groundHeight(places.House)).toBe(0)
  expect(groundHeight({ x: -5, z: 1.4 })).toBeCloseTo(0.081, 3)
  expect(groundHeight({ x: -3, z: 1.4 })).toBe(0)
  expect(groundHeight({ x: -5, z: -0.2 })).toBeCloseTo(0.076, 3)
  expect(groundHeight({ x: -5, z: -3.39 })).toBeCloseTo(0.116, 3)
  expect(groundHeight({ x: 5.5, z: -0.2 })).toBeCloseTo(0.076, 3)
  expect(groundHeight(places.Dock)).toBeCloseTo(0.105, 3)
})

function setup(key = 'playground-test') {
  const scene = new Scene()
  const focus = vi.fn()
  const bench = workbench(scene, key, vi.fn(), focus, () => 'Clearing')
  onTestFinished(() => {
    bench.close()
    localStorage.removeItem(key)
  })
  return { bench, scene }
}

it('compares a measured agent test with a player turn and ignores overlapping requests', async () => {
  const { bench } = setup()
  const first = bench.execute('Build a red hoop and test it at 100%')
  expect(bench.inspect()).toMatchObject({
    testing: true,
    objects: [{ kind: 'hoop', color: 'red' }],
  })
  expect(await bench.execute('undo')).toContain('running')
  for (let i = 0; i < 300; i++) bench.tick(1 / 60)
  expect(await first).toContain('Basket!')
  const second = bench.play(0.65)
  bench.tick(5)
  const report = await second
  expect(report).toContain('Zookeeper  /  100%')
  expect(report).toContain('You  /  65%')
  expect(bench.inspect()).toMatchObject({
    testing: false,
    results: {
      player: expect.stringContaining('65%'),
      zookeeper: expect.stringContaining('Basket!'),
    },
  })
})

it('keeps creations separate by project and restores only validated properties', async () => {
  const { bench, scene } = setup()
  await bench.execute('Make a blue ramp')
  bench.tick(0.12)
  await bench.execute('build pins')
  expect(scene.children[0].scale.x).toBe(1)
  await bench.execute('undo')
  expect(setup('second-project').bench.inspect().objects).toEqual([])
  const next = setup()
  expect(next.bench.inspect().objects).toEqual([
    { kind: 'ramp', color: 'blue' },
  ])
  localStorage.setItem(
    'third-project',
    JSON.stringify([
      null,
      { kind: 'hoop', paint: 'invalid' },
      { kind: 'target', paint: 'green', group: 'other' },
    ])
  )
  expect(setup('third-project').bench.inspect().objects).toEqual([
    { kind: 'target', color: 'green' },
  ])
})

it('settles a command on close and releases the scene', async () => {
  const { bench, scene } = setup()
  const test = bench.execute('Build and test a spring')
  bench.close()
  expect(await test).toContain('closed')
  expect(scene.children).toHaveLength(0)
  expect(await bench.execute('build a ramp')).toContain('closed')
})

it('follows a clear route through each open doorway, around walls, and down the pier', () => {
  const walls = addBuildings(new Scene())
  expect(canWalk(-3, 0, walls)).toBe(false)
  expect(canWalk(-14, 2, walls)).toBe(false)
  for (const destination of [
    { x: -5, z: -3 },
    { x: 5.5, z: -4 },
    { x: -19, z: 6 },
  ]) {
    const path = route(start, destination, walls)
    expect(path.at(-1)).toEqual(destination)
    path.forEach((step, i) =>
      expect(clearPath(i === 0 ? start : path[i - 1], step, walls)).toBe(true)
    )
  }
  expect(clearPath(places.House, { x: -5, z: -3 }, walls)).toBe(true)
  expect(clearPath(places.Workshop, { x: 5.5, z: -4 }, walls)).toBe(true)
})
