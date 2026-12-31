import { addBuildings } from '@src/lib/playground/buildings'
import { moonGate } from '@src/lib/playground/gate'
import { addGrove } from '@src/lib/playground/grove'
import { playerJump } from '@src/lib/playground/jump'
import { createKeeper } from '@src/lib/playground/keeper'
import { bindMouseLook, isGameKey } from '@src/lib/playground/lookControls'
import { distance, route } from '@src/lib/playground/route'
import { type Activity, workbench } from '@src/lib/playground/workbench'
import { addWorkshop } from '@src/lib/playground/workshop'
import {
  canWalk,
  groundHeight,
  locationName,
  type Place,
  placeLabel,
  places,
  start,
} from '@src/lib/playground/world'
import * as T from 'three'

type Point = { x: number; z: number }
type ViewPose = Point & {
  y: number
  yaw: number
  pitch: number
  atToy?: boolean
  jumpVelocity?: number
}

// The buildings and pier are baked into scenery batches. Use their bounds
// so taking a view snapshot never traverses the individual scenery instances.
const landmarks = [
  {
    name: 'Lake house',
    bounds: new T.Box3(
      new T.Vector3(-8.6, 0, -6),
      new T.Vector3(-1.4, 4.5, 0.3)
    ),
  },
  {
    name: placeLabel('Workshop'),
    bounds: new T.Box3(new T.Vector3(2, 0, -6), new T.Vector3(9, 4.5, 0.3)),
  },
  {
    name: 'Lakeside dock',
    bounds: new T.Box3(
      new T.Vector3(-19.9, -0.1, 4.8),
      new T.Vector3(-10, 0.12, 7.2)
    ),
  },
]

function describeView(
  scene: T.Scene,
  pos: T.Vector3,
  yaw: number,
  pitch: number
) {
  const direction = new T.Vector3(0, 0, -1).applyEuler(
    new T.Euler(pitch, yaw, 0, 'YXZ')
  )
  const sight = new T.Ray(pos, direction)
  const hit = new T.Vector3()
  const center = new T.Vector3()
  const objects = [...landmarks]
  for (const node of scene.children) {
    if (node instanceof T.Group && node.name && node.visible) {
      const bounds = new T.Box3().setFromObject(node)
      if (!bounds.isEmpty()) objects.push({ name: node.name, bounds })
    }
  }
  let target: string | null = null
  let closest = Infinity
  const round = (value: number) => Math.round(value * 10) / 10
  const nearby = []
  for (const { name, bounds } of objects) {
    if (sight.intersectBox(bounds, hit)) {
      const t = hit.distanceTo(pos)
      if (t < closest) {
        closest = t
        target = name
      }
    }
    const distance = bounds.distanceToPoint(pos)
    if (distance > 16) continue
    bounds.getCenter(center)
    nearby.push({
      name,
      x: round(center.x),
      y: round(center.y),
      z: round(center.z),
      distance: round(distance),
    })
  }
  const { x, y, z } = pos
  return {
    x,
    y,
    z,
    yaw,
    pitch,
    location: locationName(x, z),
    target,
    nearby: nearby.sort((a, b) => a.distance - b.distance).slice(0, 8),
  }
}

export function openScene(
  canvas: HTMLCanvasElement,
  project: string,
  notify: (a: Activity) => void,
  setLocation: (name: string) => void,
  chat: (restoreLook?: boolean) => void,
  setLooking: (active: boolean) => void,
  onFirstFrame: () => void,
  previousView?: ViewPose,
  portal?: (id: string, returnView: ViewPose) => void,
  inspectBench?: () => void,
  benchNearby?: (nearby: boolean) => void
) {
  const renderer = new T.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: false,
    powerPreference: 'high-performance',
  })
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFShadowMap
  renderer.shadowMap.autoUpdate = false
  renderer.shadowMap.needsUpdate = true
  const scene = new T.Scene()
  const walls = addBuildings(scene)
  const updateLake = addGrove(scene, walls)
  const gate = portal ? moonGate(scene) : undefined
  const camera = new T.PerspectiveCamera(61, 1, 0.045, 270)
  const controller = new AbortController()
  const workshop = addWorkshop(
    scene,
    camera,
    canvas,
    controller.signal,
    inspectBench,
    renderer,
    benchNearby
  )
  camera.rotation.order = 'YXZ'
  const pos = camera.position
  const keeper = createKeeper(scene)
  let castsShadow = false
  let shadowTime = 0
  keeper.root.traverse((node) => {
    if (node.castShadow) castsShadow = true
  })
  const bot = keeper.root.position
  const keys = new Set<string>()
  let pitch = start.pitch
  let targetPitch = pitch
  let yaw = start.yaw
  let botPath: Point[] = []
  let followTimer = 0
  let atToy = false
  const jump = playerJump()
  const target = new T.Vector3()
  let time = 0
  let location = locationName(start.x, start.z)
  let motion = 0
  const clock = new T.Timer()
  clock.connect(document)
  function visit(place: Place, moveKeeper: boolean) {
    jump.restore()
    const p = places[place]
    keys.clear()
    yaw = p.yaw
    targetPitch = pitch = p.pitch
    pos.set(p.x, 1.65, p.z)
    atToy = false
    if (!moveKeeper) return
    if (place === 'Clearing') bot.set(start.x + 1.32, 0, start.z - 3.26)
    else if (place === 'Dock') bot.set(-16, 0, 5.42)
    else bot.set(p.x + 0.61, 0, -1.23)
    if (!canWalk(bot.x, bot.z, walls)) bot.set(p.x, 0, p.z - 1.2)
    botPath = []
  }
  function followGoal() {
    return {
      x: pos.x + 1.2 * Math.cos(yaw) - 1.68 * Math.sin(yaw),
      z: pos.z - 1.68 * Math.cos(yaw) - 1.2 * Math.sin(yaw),
    }
  }
  if (
    previousView &&
    [
      previousView.x,
      previousView.y,
      previousView.z,
      previousView.pitch,
      previousView.yaw,
    ].every(Number.isFinite) &&
    canWalk(previousView.x, previousView.z, walls)
  ) {
    const p = previousView
    pos.set(p.x, p.y, p.z)
    yaw = p.yaw
    targetPitch = pitch = p.pitch
    jump.restore(p.jumpVelocity)
    atToy = p.atToy ?? Math.abs(p.y - 2.18) < 0.05
    location = locationName(pos.x, pos.z)
    setLocation(location)
    // At a dock edge or wall, avoid spawning the keeper inside the player.
    const goal =
      [
        followGoal(),
        { x: p.x + 1.6, z: p.z },
        { x: p.x - 1.6, z: p.z },
        { x: p.x, z: p.z + 1.6 },
        { x: p.x, z: p.z - 1.6 },
      ].find((point) => canWalk(point.x, point.z, walls)) ?? start
    bot.set(goal.x, 0, goal.z)
  } else {
    visit('Clearing', true)
  }
  function focus(p: T.Vector3) {
    jump.restore()
    keys.clear()
    atToy = true
    pos.set(p.x - 2.86, 2.18, p.z + 3.35)
    if (!canWalk(pos.x, pos.z, walls)) pos.x = p.x + 0.3
    yaw = Math.atan2(pos.x - p.x - 0.18, pos.z - p.z)
    targetPitch = pitch = -0.392
    target.set(p.x + 1.48, 0, p.z + 0.22)
    if (bench.following()) {
      if (distance(bot, target) > 5) bot.copy(target)
      botPath = route(bot, target, walls)
    }
  }
  const bench = workbench(
    scene,
    'zoo.playground.v1:' + project,
    notify,
    focus,
    () => location
  )
  const events = { signal: controller.signal }
  const ray = new T.Raycaster()
  function pick(x: number, y: number) {
    ray.setFromCamera(new T.Vector2(x, y), camera)
    if (ray.intersectObject(keeper.root, true).length) chat()
    else bench.pick(ray)
  }
  const look = bindMouseLook(
    canvas,
    controller.signal,
    (active) => {
      if (!active) {
        keys.clear()
        targetPitch = pitch
      }
      setLooking(active)
    },
    (dx, dy) => {
      yaw -= dx * 0.0025
      targetPitch = T.MathUtils.clamp(targetPitch - dy * 0.0025, -1.25, 1.2)
    },
    () => pick(0, 0),
    chat
  )
  // Touch and pen users can still drag to turn and tap a specific object.
  let pointer:
    | { x: number; y: number; yaw: number; pitch: number; id: number }
    | undefined
  canvas.addEventListener(
    'pointerdown',
    (e) => {
      if (
        e.button !== 0 ||
        (e.pointerType !== 'touch' && e.pointerType !== 'pen')
      )
        return
      e.preventDefault()
      canvas.focus({ preventScroll: true })
      canvas.setPointerCapture(e.pointerId)
      pointer = { x: e.clientX, y: e.clientY, yaw, pitch, id: e.pointerId }
    },
    events
  )
  canvas.addEventListener(
    'pointermove',
    (e) => {
      if (!pointer || pointer.id !== e.pointerId) return
      yaw = pointer.yaw - (e.clientX - pointer.x) * 0.005
      targetPitch = pitch = T.MathUtils.clamp(
        pointer.pitch - (e.clientY - pointer.y) * 0.004,
        -1.25,
        1.2
      )
    },
    events
  )
  canvas.addEventListener(
    'lostpointercapture',
    () => {
      pointer = undefined
    },
    events
  )
  canvas.addEventListener(
    'pointerup',
    (e) => {
      if (!pointer || pointer.id !== e.pointerId) return
      const drag = Math.hypot(e.clientX - pointer.x, e.clientY - pointer.y)
      pointer = undefined
      if (drag > 6) return
      const rect = canvas.getBoundingClientRect()
      pick(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        1 - ((e.clientY - rect.top) / rect.height) * 2
      )
    },
    events
  )
  canvas.addEventListener(
    'keydown',
    (e) => {
      if (!isGameKey(e)) return
      e.preventDefault()
      e.stopPropagation()
      if (e.code === 'Enter') {
        chat()
        return
      }
      if (e.code === 'Space') {
        if (!e.repeat && !bench.working()) {
          jump.start(atToy ? Math.max(0, pos.y - 1.64 - groundHeight(pos)) : 0)
          atToy = false
        }
        return
      }
      keys.add(e.code)
    },
    events
  )
  canvas.addEventListener('keyup', (e) => keys.delete(e.code), events)
  canvas.addEventListener('blur', () => keys.clear(), events)
  const down = (code: string) => Number(keys.has(code))

  function move(p: T.Vector3, path: Point[], amount: number) {
    const next = path[0]
    if (!next) return
    const d = distance(p, next)
    const ratio = d > 0 ? Math.min(1, amount / d) : 1
    p.x += (next.x - p.x) * ratio
    p.z += (next.z - p.z) * ratio
    if (d <= amount) path.shift()
  }

  function walk(dt: number) {
    look.update(dt)
    yaw += (down('ArrowLeft') - down('ArrowRight')) * dt * 1.8
    targetPitch = T.MathUtils.clamp(
      targetPitch + (down('ArrowUp') - down('ArrowDown')) * dt * 1.25,
      -1.25,
      1.2
    )
    // Smooth bursts across frames without accumulating motion at the pitch limits.
    pitch = T.MathUtils.damp(pitch, targetPitch, 42, dt)
    const f = down('KeyW') - down('KeyS')
    const s = down('KeyD') - down('KeyA')
    const amount =
      (dt * (keys.has('ShiftLeft') || keys.has('ShiftRight') ? 6 : 3.25)) /
      Math.max(1, Math.hypot(f, s))
    if (f || s) {
      atToy = false
      const oldX = pos.x
      const oldZ = pos.z
      const x = pos.x + (s * Math.cos(yaw) - f * Math.sin(yaw)) * amount
      const z = pos.z - (f * Math.cos(yaw) + s * Math.sin(yaw)) * amount
      if (canWalk(x, pos.z, walls)) pos.x = x
      if (canWalk(pos.x, z, walls)) pos.z = z
      if (gate?.crossed(oldX, oldZ, pos)) {
        // Release mouse look but keep the keyboard usable if a save is in progress.
        canvas.blur()
        canvas.focus({ preventScroll: true })
        pointer = undefined
        keys.clear()
        portal?.('moonvale', gate.landing)
        return
      }
    }
    const next = locationName(pos.x, pos.z)
    if (location !== next) {
      location = next
      setLocation(location)
    }
    const moving = f || s
    if (moving) motion += amount * 3.1
    const height = atToy
      ? 2.18
      : 1.64 + groundHeight(pos) + (moving ? 0.026 * Math.sin(motion) : 0)
    pos.y = jump.step(pos.y, height, dt)
    camera.rotation.set(pitch, yaw, 0, 'YXZ')
  }
  function companion(dt: number) {
    const toy = bench.destination()
    followTimer -= dt
    if (!bench.following()) botPath = []
    else if (followTimer <= 0) {
      const d = distance(bot, pos)
      followTimer = 0.42
      if (atToy && toy) {
        target.set(toy.x + 1.48, 0, toy.z + 0.22)
        if (distance(bot, target) > 0.25) botPath = route(bot, target, walls)
      } else if (d > 3.65 || d < 1.05) {
        const goal = followGoal()
        botPath = route(bot, canWalk(goal.x, goal.z, walls) ? goal : pos, walls)
      }
    }
    move(bot, botPath, dt * 5.1)
    keeper.animate(
      time,
      dt,
      atToy && toy && bench.working() ? toy : pos,
      botPath.length > 0,
      atToy && bench.working() && bench.following(),
      groundHeight(bot)
    )
  }

  let pixelScale = 1
  let slowFrames = 0
  const resize = () => {
    const { clientWidth: w, clientHeight: h } = canvas
    if (!w || !h) return
    camera.aspect = w / h
    camera.fov = T.MathUtils.clamp(63 / Math.min(1, camera.aspect), 53, 83)
    camera.updateProjectionMatrix()
    renderer.setPixelRatio(
      pixelScale *
        Math.min(1.5, window.devicePixelRatio, Math.sqrt(2200000 / (w * h)))
    )
    renderer.setSize(w, h, false)
  }
  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  resize()
  let firstFrame = true
  renderer.setAnimationLoop(() => {
    clock.update()
    const elapsed = Math.min(0.25, clock.getDelta())
    bench.tick(elapsed)
    if (!canvas.isConnected || !canvas.clientWidth || document.hidden) return
    const dt = Math.min(0.12, elapsed)
    // Back off resolution on software WebGL and integrated GPUs.
    slowFrames = elapsed > 0.05 ? slowFrames + 1 : Math.max(0, slowFrames - 1)
    if (slowFrames > 16 && pixelScale > 0.65) {
      pixelScale = Math.max(0.65, pixelScale - 0.175)
      slowFrames = 0
      resize()
    }
    time += dt
    const steps = Math.ceil(dt / 0.035) || 1
    for (let i = 0; i < steps; i++) walk(dt / steps)
    camera.updateMatrixWorld()
    companion(dt)
    if (castsShadow && time >= shadowTime) {
      renderer.shadowMap.needsUpdate = true
      shadowTime = time + 1 / (botPath.length ? 30 : 8)
    }
    updateLake(time, camera)
    gate?.draw(time)
    renderer.render(scene, workshop.view())
    if (firstFrame && keeper.materialReady()) {
      firstFrame = false
      onFirstFrame()
    }
  })
  return {
    hasKeeper: true,
    setAppearance: keeper.setAppearance,
    resumeLook: () => look.start(),
    visit: (place: Place) => visit(place, bench.following()),
    setWorkshop: workshop.update,
    setWorkshopGeometry: workshop.setGeometry,
    view: () => ({
      ...describeView(scene, pos, yaw, pitch),
      keeper: {
        x: bot.x,
        z: bot.z,
        outfit: keeper.root.userData.outfit,
        following: bench.following(),
      },
      workshop: workshop.context(),
      atToy,
      jumpVelocity: jump.velocity,
    }),
    bench,
    close() {
      controller.abort()
      observer.disconnect()
      renderer.setAnimationLoop(null)
      clock.dispose()
      gate?.map.dispose()
      workshop.dispose()
      bench.close()
      keeper.dispose()
      scene.traverse((node) => {
        if (node instanceof T.InstancedMesh) node.dispose()
        if (node instanceof T.DirectionalLight) node.dispose()
        if (node instanceof T.Mesh || node instanceof T.LineSegments) {
          node.geometry.dispose()
          if (node.material instanceof T.Material) node.material.dispose()
          else node.material.forEach((m: T.Material) => m.dispose())
        }
      })
      scene.clear()
      renderer.dispose()
    },
  }
}
