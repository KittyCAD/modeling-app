import { playerJump } from './jump'
import { addCanoe, type CanoePose } from './canoe'
import { encounter } from './encounter'
import * as T from 'three'
import { moonGate } from './gate'
import { addWorkshop } from './workshop'
import { addBuildings } from './buildings'
import { addGrove } from './grove'
import stands from './stands.json'
import { treeSurvey } from './treeSurvey'
import { createKeeper } from './keeper'
import { bindMouseLook, isGameKey } from './lookControls'
import {
  canWalk,
  canTravel, travelStep, immersion, canoeLimit, lakeRadius,
  groundHeight,
  locationName,
  placeLabel,
  places,
  start,
  type Place,
} from './world'
import { clearPath, distance, route } from './route'
import { workbench, type Activity } from './workbench'

type Point = { x: number; z: number }
type ViewPose = Point & {
  y: number; yaw: number; pitch: number; canoe?: CanoePose
  atToy?: boolean
  jumpVelocity?: number
  keeper?: Point & {following:boolean; yaw:number}
  time?:number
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
  const edits: unknown[] = []
  let editBudget = 2200
  for (const node of scene.children) {
    if (Array.isArray(node.userData.edits) && editBudget > 0) {
      for (const hint of node.userData.edits) {
        // Keep snapshots cloneable even if a layer registers a scene object.
        try {
          const text = JSON.stringify(hint)
          if (text && text.length <= editBudget) {
            edits.push(JSON.parse(text))
            editBudget -= text.length + 1
          }
        } catch {
          // A circular hint is not an editable JSON value.
        }
      }
    }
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
    edits,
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
  previousView?: ViewPose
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
  const updateLake = addGrove(scene, walls, renderer)
  let survey = treeSurvey(stands, updateLake.tracks)
  const canoe = addCanoe(scene)
  const gate = moonGate(scene)
  const camera = new T.PerspectiveCamera(61, 1, 0.045, 270)
  camera.rotation.order = 'YXZ'
  const pos = camera.position
  const keeper = createKeeper(scene)
  const meet = encounter(keeper.h)
  let butterflyQueued = false
  let butterflyAt = -Infinity
  function cancelButterfly(){
    butterflyQueued = false
    butterflyAt = -Infinity
  }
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
  const gestures = ['idle','wave','salute','present','scout']
  let poseIndex = 0
  let posedAt = -1
  function currentGesture(){
    if (time - butterflyAt < 8.25) return time - butterflyAt > 6.8 ? 'wave' : 'idle'
    // A greeting as she arrives, then an occasional look over the lake.
    // Keep the selection so G advances to Present even after the salute ends.
    if (posedAt >= 0) {
      const gesture = gestures[poseIndex]
      return gesture === 'salute' && time - posedAt >= 2 ? 'idle' : gesture
    }
    if(time>.9 && time<3.35) return 'wave'
    const beat=time%37
    if(beat>17 && beat<20.5) return 'scout'
    return 'idle'
  }
  let location = locationName(start.x, start.z)
  let motion = 0
  const clock = new T.Timer()
  clock.connect(document)
  function visit(place: Place, moveKeeper: boolean) {
    jump.restore()
    cancelButterfly()
    canoe.moveTo()
    const p = places[place]
    keys.clear()
    yaw = p.yaw
    targetPitch = pitch = p.pitch
    pos.set(p.x, 1.65, p.z)
    atToy = false
    if (!moveKeeper) return
    if (place === 'Clearing') bot.set(start.x + 2.45, 0, start.z - 2.65)
    else if (place === 'Dock') bot.set(-16, 0, 5.42)
    else bot.set(p.x + 0.61, 0, -1.23)
    if (!canWalk(bot.x, bot.z, walls)) bot.set(p.x, 0, p.z - 1.2)
    botPath = []
  }
  // Prefer her current side of the player so a blocked goal never sends her
  // through the camera. Check the space between them too, especially at walls.
  function besidePlayer(radius: number) {
    const angle = distance(bot, pos) > 0.01
      ? Math.atan2(bot.z - pos.z, bot.x - pos.x)
      : Math.PI / 2 - yaw
    for (const step of [0, 1, -1, 2, -2, 3, -3, 4]) {
      const a = angle + step * Math.PI / 4
      const point = { x: pos.x + radius * Math.cos(a), z: pos.z + radius * Math.sin(a) }
      if (clearPath(pos, point, walls)) return point
    }
  }
  function followGoal() {
    const preferred = {
      x: pos.x + 1.2 * Math.cos(yaw) - 1.68 * Math.sin(yaw),
      z: pos.z - 1.68 * Math.cos(yaw) - 1.2 * Math.sin(yaw),
    }
    return clearPath(pos, preferred, walls) ? preferred : besidePlayer(1.65)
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
    canTravel(previousView.x, previousView.z, walls)
  ) {
    const p = previousView
    pos.set(p.x, p.y, p.z)
    yaw = p.yaw
    targetPitch = pitch = p.pitch
    jump.restore(p.jumpVelocity)
    atToy = p.atToy ?? (Math.abs(p.y - 2.18) < 0.05)
    location = locationName(pos.x, pos.z)
    setLocation(location)
    const goal = followGoal() ?? start
    if (distance(start,pos)<0.5) bot.set(start.x+2.45,0,start.z-2.65)
    else bot.set(goal.x, 0, goal.z)
  } else {
    visit('Clearing', true)
  }
  function focus(p: T.Vector3) {
    jump.restore()
    if (canoe.active()) canoe.moveTo()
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
  function board(save?:CanoePose, view = previousView) {
    jump.restore()
    cancelButterfly()
    atToy=false
    keys.clear()
    botPath=[]
    // Once the player is on the water, the normal land planner must not
    // chase a water target. Meet the player on the pier instead.
    if(bench.following()) {
      const mooring={x:-16.85,z:5.86}
      if(save) bot.set(mooring.x,0,mooring.z)
      else botPath=route(bot,mooring,walls)
    }
    canoe.moveTo(save ?? canoe.save())
    yaw=save && view ? view.yaw : Math.PI/2
    pitch=targetPitch=save && view ? view.pitch : -.24
    canoe.drive(0,0,0,false,pos)
    setLocation(location='Pinewater Lake · Canoe')
  }
  function returnToDock(){
    jump.restore()
    keys.clear()
    canoe.moveTo()
    pos.set(-15.3,1.745,6)
    yaw=2.82
    pitch=targetPitch=-.53
    setLocation(location='Lakeside dock')
    followTimer=0
  }
  const saved=previousView?.canoe
  if(saved && [saved.x,saved.z,saved.heading,previousView?.yaw,previousView?.pitch].every(Number.isFinite)
    && lakeRadius(saved.x,saved.z)<=canoeLimit+.01) board(saved)
  const controller = new AbortController()
  const workshop = addWorkshop(scene, camera, canvas, controller.signal, window.playground.inspectBench, renderer, window.playground.benchNearby)
  const events = { signal: controller.signal }
  const ray = new T.Raycaster()
  camera.userData.dropHeight = (x:number,z:number) =>
    canWalk(x,z,walls,.13) ? groundHeight({x,z}) : undefined
  camera.userData.canoeMount = () => canoe.boat
  function pick(x: number, y: number) {
    if (!canvas.dispatchEvent(new Event('use-held-item', {cancelable:true}))) return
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
    (resume) => {
      clearInput()
      chat(resume)
    },
    () => true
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
      if (e.code === 'KeyE') {
        if (e.repeat) return
        if (canoe.active()) returnToDock()
        else if (canoe.near(pos) && !bench.working()) board()
        return
      }
      if (e.code === 'KeyB') {
        if (!e.repeat && time - butterflyAt >= 8.25) butterflyQueued = true
        return
      }
      if(e.code === 'KeyG'){
        cancelButterfly()
        if(!e.repeat){
          posedAt = time
          poseIndex = (poseIndex+1)%gestures.length
        }
        return
      }
      if (e.repeat && !keys.has(e.code)) return
      if (e.code === 'Space' && (canoe.active() || immersion(pos.x,pos.z) > .2)) return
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
  canvas.addEventListener('keyup', (e) => {
    keys.delete(e.code)
  }, events)
  function clearInput() {
    keys.clear()
  }
  canvas.addEventListener('blur', clearInput, events)
  window.addEventListener('blur', clearInput, events)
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
    if (canoe.active()) {
      yaw += canoe.drive(dt, f, -s, keys.has('ShiftLeft') || keys.has('ShiftRight'), pos)
      camera.rotation.set(pitch, yaw, 0, 'YXZ')
      return
    }
    const fast = keys.has('ShiftLeft') || keys.has('ShiftRight')
    const wet = immersion(pos.x,pos.z)
    const speed = T.MathUtils.lerp(fast ? 6 : 3.25, fast ? 3.65 : 2.05, wet)
    const amount = dt * speed / Math.max(1, Math.hypot(f, s))
    if (f || s) {
      atToy = false
      const oldX = pos.x, oldZ = pos.z
      const x = pos.x + (s * Math.cos(yaw) - f * Math.sin(yaw)) * amount
      const z = pos.z - (f * Math.cos(yaw) + s * Math.sin(yaw)) * amount
      travelStep(pos, x, z, walls)
      if (gate.crossed(oldX,oldZ,pos)) {
        look.release()
        pointer = undefined
        keys.clear()
        cancelButterfly()
        window.playground.portal('moonvale', {...gate.landing,y:1.65,pitch:start.pitch,time})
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
    const standing = atToy
      ? 2.18
      : 1.64 + groundHeight(pos) + (moving ? 0.026 * Math.sin(motion) : 0)
    const depth = immersion(pos.x,pos.z)
    const afloat = .105 + .025*Math.sin(time*2.3) + (moving ? .042*Math.sin(motion*.72) : 0)
    const height = T.MathUtils.lerp(standing, afloat, depth)
    pos.y = jump.step(pos.y, height, dt)
    camera.rotation.set(pitch, yaw, 0, 'YXZ')
  }
  function companion(dt: number) {
    const toy = bench.destination()
    followTimer -= dt
    if (!bench.following()) botPath = []
    else if (!canoe.active() && followTimer <= 0) {
      const d = distance(bot, pos)
      followTimer = 0.42
      if (atToy && toy) {
        target.set(toy.x + 1.48, 0, toy.z + 0.22)
        if (distance(bot, target) > 0.25) botPath = route(bot, target, walls)
      } else if (d > 3.65 || d < 1.05) {
        const goal = d < 1.05 ? besidePlayer(1.65) : followGoal()
        botPath = goal ? route(bot, goal, walls) : []
      }
    }
    move(bot, botPath, dt * 5.1)
    // A restored view or a player walking across her route can still overlap.
    if (!canoe.active() && distance(bot, pos) < 0.8) {
      const safe = besidePlayer(0.85)
      if (safe) bot.set(safe.x, bot.y, safe.z)
      botPath = []
    }
    // If she's still following when B is pressed, wait for her feet to settle.
    if (botPath.length || bench.working()) {
      butterflyAt = -Infinity
    } else if (butterflyQueued) {
      butterflyAt = time
      butterflyQueued = false
    }
    keeper.animate(
      time,
      dt,
      atToy && toy && bench.working() ? toy : pos,
      botPath.length > 0,
      atToy && bench.working() && bench.following(),
      groundHeight(bot),
      currentGesture()
    )
    const elapsed = time - butterflyAt
    meet(elapsed, elapsed < 8.25 ? 'land' : 'none')
  }

  // Called only on a newly warmed scene. The player may have walked,
  // turned, boarded the canoe or crossed the portal while it was loading.
  function syncView(p:ViewPose) {
    if (!p || ![p.x,p.y,p.z,p.yaw,p.pitch].every(Number.isFinite)) return
    if (typeof p.time==='number' && Number.isFinite(p.time)) time=p.time
    {
      if (p.canoe && [p.canoe.x,p.canoe.z,p.canoe.heading].every(Number.isFinite)
        && lakeRadius(p.canoe.x,p.canoe.z)<=canoeLimit+.01) board(p.canoe,p)
      else if(canTravel(p.x,p.z,walls)){
        if(canoe.active()) canoe.moveTo()
        pos.set(p.x,p.y,p.z)
        yaw=p.yaw
        pitch=targetPitch=p.pitch
        jump.restore(p.jumpVelocity)
        atToy = p.atToy ?? (Math.abs(p.y - 2.18) < 0.05)
        setLocation(location=locationName(p.x,p.z))
      }
    }
    const k=p.keeper
    if(k && [k.x,k.z,k.yaw].every(Number.isFinite) && canWalk(k.x,k.z,walls)){
      bot.set(k.x,0,k.z)
      keeper.root.rotation.y=k.yaw
      bench.setFollowing(k.following)
      botPath=[]
      followTimer=.25
    }
  }
  function applyWorldChanges(json:Record<string,unknown>) {
    const trees=json['stands.json']
    if (Object.keys(json).length!==1 || !Array.isArray(trees)) return false
    if(!updateLake.applyStands(trees)) return false
    survey=treeSurvey(trees,updateLake.tracks)
    changed()
    return true
  }
  // All mounted blockers use the same collision list as the route planner.
  // Refresh paths and only relocate actors inside a changed footprint.
  function changed() {
    renderer.shadowMap.needsUpdate = true
    function unstick(point:T.Vector3, valid = canWalk) {
      if(valid(point.x,point.z,walls)) return
      for (let r=.15;r<3;r+=.15) {
        for (let i=0;i<16;i++) {
          const x=point.x+r*Math.cos(i*Math.PI/8),z=point.z+r*Math.sin(i*Math.PI/8)
          if (valid(x,z,walls)) {point.x=x;point.z=z;return}
        }
      }
    }
    if(!canoe.active()) unstick(pos, canTravel)
    unstick(bot)
    botPath=[]
    followTimer=0
  }
  const live = { scene, camera, walls, renderer, changed,
    tick: undefined as ((dt: number, time: number) => void) | undefined }
  // Start with a smaller framebuffer while the scene and reflection warm up.
  let pixelScale = 0.75
  let fastFrames = 0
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
  function rendered() {
    if (firstFrame && keeper.materialReady()) {
      firstFrame = false
      onFirstFrame()
    }
  }
  let animation = requestAnimationFrame(frame)
  function frame() {
    animation = requestAnimationFrame(frame)
    clock.update()
    const elapsed = Math.min(0.25, clock.getDelta())
    bench.tick(elapsed)
    if (!canvas.isConnected || !canvas.clientWidth || document.hidden) return
    const dt = Math.min(0.12, elapsed)
    // Back off resolution on software WebGL and integrated GPUs.
    slowFrames = elapsed > 0.05 ? slowFrames + 1 : Math.max(0, slowFrames - 1)
    fastFrames = elapsed < 0.032 ? fastFrames + 1 : 0
    if (fastFrames >= 90 && pixelScale < 1) {
      pixelScale = Math.min(1, pixelScale + 0.125)
      fastFrames = 0
      resize()
    }
    if (slowFrames > 16 && pixelScale > 0.65) {
      pixelScale = Math.max(0.65, pixelScale - 0.175)
      slowFrames = 0
      resize()
    }
    time += dt
    const steps = Math.ceil(dt / 0.035) || 1
    for (let i = 0; i < steps; i++) {
      walk(dt / steps)
    }
    gate.draw(time)
    camera.updateMatrixWorld()
    companion(dt)
    if (castsShadow && time >= shadowTime) {
      renderer.shadowMap.needsUpdate = true
      shadowTime = time + 1 / (botPath.length || time - butterflyAt < 8.25 || currentGesture()!=='idle' ? 30 : 8)
    }
    canoe.tick(time, dt)
    camera.userData.aboard = canoe.active()
    camera.userData.canBoard = !bench.working() && canoe.near(pos)
    camera.userData.swimming = !canoe.active() && pos.y < .6 && immersion(pos.x,pos.z) > .5
    live.tick?.(dt, time)
    updateLake(time, camera)
    renderer.render(scene, workshop.view())
    rendered()
  }
  return {
    live,
    resumeLook: () => look.start(),
    visit: (place: Place) => visit(place, bench.following()),
    setWorkshop: workshop.update,
    setWorkshopGeometry: workshop.setGeometry,
    syncView,
    applyWorldChanges,
    view: () => ({
      ...describeView(scene,pos,yaw,pitch),trees:survey(pos,yaw),
      workshop: workshop.context(),
      atToy, jumpVelocity: jump.velocity,
          ...(canoe.active()?{location,canoe:canoe.save()}:{}),
      time,
      keeper:{x:bot.x,z:bot.z,yaw:keeper.root.rotation.y,following:bench.following(),outfit:keeper.root.userData.outfit},
    }),
    bench,
    close() {
      controller.abort()
      observer.disconnect()
      cancelAnimationFrame(animation)
      gate.map.dispose()
      workshop.dispose()
      clock.dispose()
      bench.close()
      const insect=keeper.root.getObjectByName('Bluewing')
      if(insect)scene.add(insect)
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
