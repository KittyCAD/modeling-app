import { expect, it } from 'vitest'
import { Group, Vector3 } from 'three'
import {
  ExplodedAssembly,
  startPartOrbit,
  type PartModel,
} from '@src/lib/kcl/exploded/explosion'

it('fits wide and narrow editors while separating and reassembling parts', () => {
  const root = { path: 'main', name: 'main', imports: ['left', 'right'] }
  const children = root.imports.map((path) => ({
    path,
    name: path,
    imports: [],
  }))
  const models = new Map(
    [root, ...children].map((node, i) => [
      node,
      {
        owner: new Group(),
        center: new Vector3([0, -30, 30][i], 0, 0),
        span: node === root ? 100 : 30,
      },
    ])
  )
  const view = new ExplodedAssembly(root, models)
  const checkFit = () => {
    for (const [width, height] of [
      [1200, 400],
      [320, 900],
    ]) {
      const scale = view.fitScale(width, height)
      for (const [node, pose] of view.poses) {
        const radius = (models.get(node)!.span * pose.scale.x) / 2
        expect((Math.abs(pose.position.x) + radius) * scale).toBeLessThan(
          width / 2
        )
        expect((Math.abs(pose.position.y) + radius) * scale).toBeLessThan(
          height / 2
        )
      }
    }
  }
  const initial = view.fitScale(1200, 400)
  view.open(root, children, 0)
  for (const time of [0, 325, 650]) {
    view.advance(time)
    checkFit()
  }
  const spread = view.fitScale(1200, 400)
  expect(spread).toBeGreaterThan(initial)
  view.poses.get(children[0])!.rotateY(Math.PI / 2)
  expect(view.fitScale(1200, 400)).toBe(spread)
  view.back(700)
  view.advance(1025)
  checkFit()
  expect(view.fitScale(1200, 400)).toBeGreaterThan(initial)
  view.advance(1350)
  expect(view.fitScale(1200, 400)).toBeCloseTo(initial)
})

it('opens direct children at their installed positions, drills into one child, and reverses each level', () => {
  const hierarchy: Record<string, string[]> = {
    assembly: ['pack', 'saddle', 'params'],
    pack: ['fan', 'shroud'],
    saddle: [],
    params: [],
    fan: [],
    shroud: [],
  }
  const modules = new Map(
    Object.entries(hierarchy).map(([path, imports]) => [
      path,
      { path, name: path, imports },
    ])
  )
  const nodes = [...modules.values()]
  const [root, pack, saddle, params, fan, shroud] = nodes
  const models = new Map(
    nodes
      .filter((n) => n !== params)
      .map((n, i) => [
        n,
        {
          owner: new Group(),
          center: new Vector3(i * 10, 0, 0),
          span: 100 / (i + 1),
        } satisfies PartModel,
      ])
  )
  const view = new ExplodedAssembly(root, models)
  view.poses.get(root)!.rotateZ(Math.PI / 2)
  expect(view.open(root, [pack, saddle, params], 0)).toBe(true)
  expect([...view.poses.keys()]).toEqual([pack, saddle])
  const installed = view.poses.get(pack)!
  expect(installed.position.x).toBeCloseTo(0)
  expect(installed.position.y).toBeCloseTo(36)
  view.advance(325)
  expect(view.poses.has(root)).toBe(false)
  expect(view.poses.get(pack)!.position.y).not.toBeCloseTo(36)
  view.advance(800)
  expect([...view.poses.keys()]).toEqual([pack, saddle])
  const prior = view.poses.get(pack)!.clone(false)
  expect(view.open(pack, [root, fan, shroud], 900)).toBe(true)
  const installedFan = view.poses.get(fan)!.position.clone()
  expect(view.poses.has(pack)).toBe(false)
  view.advance(1700)
  expect([...view.poses.keys()]).toEqual([fan, shroud])
  expect(view.trail).toEqual([root, pack])
  const separatedFan = view.poses.get(fan)!.position.clone()
  expect(separatedFan.distanceTo(installedFan)).toBeGreaterThan(1)
  expect(view.back(1800)).toBe(true)
  expect(view.poses.get(fan)!.position).toEqual(separatedFan)
  expect(view.moving).toBe(true)
  view.advance(2125)
  expect(
    view.poses
      .get(fan)!
      .position.distanceTo(separatedFan.clone().lerp(installedFan, 0.5))
  ).toBeCloseTo(0)
  expect(view.back(2200)).toBeUndefined()
  view.advance(2449)
  expect([...view.poses.keys()]).toEqual([fan, shroud])
  view.advance(2450)
  expect(view.moving).toBe(false)
  expect([...view.poses.keys()]).toEqual([pack, saddle])
  expect(view.poses.get(pack)!.position).toEqual(prior.position)
  expect(view.poses.get(pack)!.scale).toEqual(prior.scale)
  expect(view.back(2700)).toBe(true)
  view.advance(3349)
  expect(view.poses.has(root)).toBe(false)
  view.advance(3350)
  expect([...view.poses.keys()]).toEqual([root])
  expect(view.poses.get(root)!.rotation.z).toBeCloseTo(Math.PI / 2)
})

it('opens a leaf for inspection and can reverse a flight before it finishes', () => {
  const rootFile = { path: 'root', name: 'root', imports: ['leaf'] }
  const leafFile = { path: 'leaf', name: 'leaf', imports: [] }
  const [root, leaf] = [rootFile, leafFile]
  const models = new Map(
    [root, leaf].map((n) => [
      n,
      {
        owner: new Group(),
        span: 1,
        center: new Vector3(999, 0, 0),
      },
    ])
  )
  const view = new ExplodedAssembly(root, models)
  view.open(root, [leaf], 0)
  expect(view.poses.get(leaf)!.position.length()).toBe(0)
  view.advance(700)
  const scaleBeforeOpening = view.poses.get(leaf)!.scale.clone()
  view.open(leaf, [], 750)
  view.advance(840)
  const scaleMidFlight = view.poses.get(leaf)!.scale.clone()
  expect(view.back(840)).toBe(true)
  expect(view.moving).toBe(true)
  expect(view.poses.get(leaf)!.scale).toEqual(scaleMidFlight)
  view.advance(1165)
  expect(view.poses.get(leaf)!.scale.x).toBeCloseTo(
    (scaleBeforeOpening.x + scaleMidFlight.x) / 2
  )
  view.advance(1600)
  expect(view.poses.get(leaf)!.scale).toEqual(scaleBeforeOpening)
  expect(view.poses.size).toBe(1)
  expect(view.trail).toEqual([root])
})

it('keeps the model vertical aligned on screen during orbit, drill-down, and Back', () => {
  const modules = ['root', 'child', 'leaf'].map((path, i, paths) => ({
    path,
    name: path,
    imports: paths.slice(i + 1, i + 2),
  }))
  const nodes = modules
  const [root, child, leaf] = nodes
  const models = new Map(
    nodes.map((node) => [
      node,
      {
        owner: new Group(),
        span: 10,
        center: new Vector3(),
      },
    ])
  )
  const view = new ExplodedAssembly(root, models)
  const viewport = document.createElement('div')
  Object.defineProperties(viewport, {
    clientWidth: { value: 1024 },
    clientHeight: { value: 768 },
  })
  view.poses.get(root)!.rotation.set(0.6, -0.8, 0)
  view.open(root, [child], 0)
  view.advance(700)
  const part = view.poses.get(child)!
  const center = part.position.clone()
  const vertical = () => new Vector3(0, 1, 0).applyQuaternion(part.quaternion)
  const initialUp = vertical()
  const drag = startPartOrbit(part, viewport)
  drag(120, 0)
  expect(vertical().distanceTo(initialUp)).toBeLessThan(1e-8)
  for (let i = 0; i < 48; i++) {
    drag(6, 30)
    expect(vertical().x).toBeCloseTo(0, 8)
  }
  expect(vertical().distanceTo(initialUp)).toBeLessThan(1e-8)
  expect(part.position).toEqual(center)
  const orientation = part.quaternion.clone()
  view.open(child, [leaf], 800)
  view.advance(1500)
  const nested = view.poses.get(leaf)!
  expect(nested.quaternion.angleTo(orientation)).toBeCloseTo(0)
  startPartOrbit(nested, viewport)(180, 120)
  view.back(1600)
  view.advance(1925)
  expect(view.poses.has(child)).toBe(false)
  expect(
    new Vector3(0, 1, 0).applyQuaternion(view.poses.get(leaf)!.quaternion).x
  ).toBeCloseTo(0, 8)
  view.advance(2250)
  expect(view.poses.has(leaf)).toBe(false)
  expect(view.poses.get(child)!.quaternion.angleTo(orientation)).toBeCloseTo(0)
})

it.each([
  ['main', false],
  ['body-on-chassis', false],
  ['main', true],
] as const)(
  'returns directly to %s in one flight (retargeting: %s)',
  (destination, retargeting) => {
    const hierarchy: Record<string, string[]> = {
      main: ['body-on-chassis', 'interior'],
      'body-on-chassis': ['powered-chassis', 'shell'],
      'powered-chassis': ['engine', 'frame'],
      engine: ['piston', 'crank'],
      interior: [],
      shell: [],
      frame: [],
      piston: [],
      crank: [],
    }
    const modules = new Map(
      Object.entries(hierarchy).map(([path, imports]) => [
        path,
        { path, name: path, imports },
      ])
    )
    const nodes = [...modules.values()]
    const byPath = new Map(nodes.map((n) => [n.path, n]))
    const models = new Map(
      nodes.map((node, i) => [
        node,
        {
          owner: new Group(),
          span: 100 / (i + 1),
          center: new Vector3(i * 3, i, -i),
        },
      ])
    )
    const root = byPath.get('main')!
    const view = new ExplodedAssembly(root, models)
    const destinationDepth = destination === 'main' ? 0 : 2
    let saved = new Map<typeof root, Group>()
    let destinationScale = 0
    let installedPiston = new Vector3()
    for (const [i, path] of [
      'main',
      'body-on-chassis',
      'powered-chassis',
      'engine',
    ].entries()) {
      const node = byPath.get(path)!
      const part = view.poses.get(node)!
      part.rotation.set(0.1 * i, 0.2 * i, 0)
      if (i === destinationDepth) {
        saved = new Map([...view.poses].map(([n, p]) => [n, p.clone(false)]))
        destinationScale = view.fitScale(1024, 768)
        installedPiston = models
          .get(byPath.get('piston')!)!
          .center.clone()
          .sub(models.get(node)!.center)
          .multiply(part.scale)
          .applyQuaternion(part.quaternion)
          .add(part.position)
      }
      const children = node.imports.map((name) => byPath.get(name)!)
      expect(view.open(node, children, i * 1000)).toBe(true)
      view.advance(i * 1000 + 650)
    }
    const piston = byPath.get('piston')!
    if (retargeting) {
      expect(view.back(3700, byPath.get('body-on-chassis'))).toBe(true)
      view.advance(4000)
    }
    const start = view.poses.get(piston)!.position.clone()
    expect(view.back(4000, byPath.get(destination))).toBe(true)
    view.advance(4325)
    expect(
      view.poses
        .get(piston)!
        .position.distanceTo(start.clone().lerp(installedPiston, 0.5))
    ).toBeCloseTo(0, 8)
    view.advance(4649)
    expect([...view.poses.keys()].map((n) => n.path)).toEqual([
      'piston',
      'crank',
    ])
    view.advance(4650)
    expect(view.moving).toBe(false)
    expect(view.fitScale(1024, 768)).toBeCloseTo(destinationScale)
    expect([...view.poses.keys()]).toEqual([...saved.keys()])
    for (const [node, previous] of saved) {
      const restored = view.poses.get(node)!
      expect(restored.position).toEqual(previous.position)
      expect(restored.scale).toEqual(previous.scale)
      expect(restored.quaternion.angleTo(previous.quaternion)).toBeCloseTo(0)
    }
    expect(view.trail.at(-1)?.path).toBe(destination)
  }
)
