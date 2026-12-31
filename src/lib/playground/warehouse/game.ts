import { bindMouseLook } from '@src/lib/playground/lookControls'
import schedule from '@src/lib/playground/warehouse/building.json'
import { workCrew } from '@src/lib/playground/warehouse/droid'
import { environment } from '@src/lib/playground/warehouse/environment'
import {
  loadPortalNames,
  portalEditor,
  renamePortal,
} from '@src/lib/playground/warehouse/portalNames'
import { shiftGuide } from '@src/lib/playground/warehouse/shiftGuide'
import { fitOut } from '@src/lib/playground/warehouse/markings'
import {
  type Bay,
  bays,
  buildingModel,
  crossesPortal,
  department,
  depth as hallDepth,
  equipment,
  grade,
  guideFloor,
  landing,
  office,
  packing,
  type Portal,
  portalAt,
  portalCapacity,
  portals,
  type Pose,
  start,
  stationAt,
  walkable,
  width as hallWidth,
} from '@src/lib/playground/warehouse/site'
import * as T from 'three'
import './game.css'

type Mode = 'Walk' | 'Plan' | 'Foundations'
type Play = {
  canvas: HTMLCanvasElement
  hud: HTMLElement
  previousView?: unknown
  location: (value: string) => void
  ready: () => void
  chat: (resume: boolean) => void
  looking: (active: boolean) => void
  inspectBench: (station: string) => void
  portal: (id: string, returnView: unknown) => void
  projectPortal?: (request: {
    id: string
    name: string
    defaultName: string
    destination?: string
    enter: boolean
  }) => void
  attach: (game: object) => void
}
const play = (window as unknown as { playground: Play }).playground
const { canvas, hud } = play
const lifetime = new AbortController()
const events = { signal: lifetime.signal }
const renderer = new T.WebGLRenderer({
  canvas,
  antialias: true,
  preserveDrawingBuffer: true,
})
const scene = new T.Scene()
const eye = new T.PerspectiveCamera(65, 1, 0.05, 330)
const overhead = new T.OrthographicCamera(-50, 50, 35, -35, 0.1, 350)
const env = environment(scene, renderer)
const model = buildingModel([...schedule.families, ...equipment], env.materials)
model.walls.push(...env.walls)
loadPortalNames(portals)
const fit = fitOut(model.walls)
const crew = workCrew(scene, model.walls)
env.contactShadows(model.walls)
scene.add(model.foundations, model.building, model.overhead, fit.room, fit.high)
const sky = scene.background
const haze = scene.fog
const blueprint = new T.Color(0x122639)
const gridSize = hallWidth + 48
const grid = new T.GridHelper(gridSize, gridSize / 3, 0x557385, 0x2c445a)
grid.position.set(hallWidth / 2, -2.2, -hallDepth / 2)
scene.add(grid)
const highlight = new T.LineSegments(
  new T.EdgesGeometry(new T.BoxGeometry()),
  new T.LineBasicMaterial({ color: 0xffbd23, depthTest: false, fog: false })
)
highlight.matrixAutoUpdate = false
highlight.renderOrder = 4
highlight.visible = false
scene.add(highlight)
const pointer = new T.Vector2()
const ray = new T.Raycaster()
const held = new Set<string>()
let mode: Mode = 'Walk'
let paused = false
let inspect = false
let pose: Pose = { ...start }
const guide = shiftGuide(scene, model.walls, pose, guideFloor)
let location = ''
let dirty = true
let currentMember = ''
let hovered = false
let drag: { x: number; y: number } | undefined

function overlay(tag: string, className: string) {
  const element = document.createElement(tag)
  element.className = className
  element.dataset.playPrompt = ''
  hud.append(element)
  return element
}
const tabs = overlay('nav', 'views')
const info = overlay('div', 'element')
const hint = overlay('div', 'hint')
const destinations = overlay('div', 'destinations')
const tour = overlay('aside', 'tour')
const stops = [
  ['arrival', 'Visitors enter on the west. Trucks use the south gate.'],
  ['main', 'From the office, press E to open the building in Design.'],
  ['d01', 'Incoming stock starts here. Follow the aisle to manufacturing.'],
  ['m01', 'Press E inside a marked bay to work on its machine.'],
  ['a01', 'Parts come together here. Keep the taped lanes clear.'],
  ['pack', 'Box, weigh and label each order at P01.'],
  ['shipping', 'Stage the order at the dock. That’s the whole route!'],
]
let stop = -1
const title = document.createElement('strong')
const line = document.createElement('span')
const nextStop = document.createElement('button')
const dismiss = document.createElement('button')
dismiss.textContent = '×'
dismiss.title = 'Close tour (T)'
tour.append(title, line, nextStop, dismiss)
function showTour() {
  tour.hidden = mode !== 'Walk' || stop === stops.length || inspect
  title.textContent =
    stop < 0
      ? 'Zookeeper  /  First shift'
      : 'Zookeeper  /  ' + (stop + 1) + ' of ' + stops.length
  line.textContent =
    stop < 0 ? 'Want to see how a part gets out the door?' : stops[stop]?.[1]
  nextStop.textContent =
    stop < 0
      ? 'Take the tour'
      : stop === stops.length - 1
        ? 'Finish'
        : 'Next stop →'
}
function toggleTour() {
  if (paused) return
  stop = stop === stops.length ? -1 : stops.length
  showTour()
  canvas.focus({ preventScroll: true })
}
dismiss.addEventListener('click', toggleTour, events)
nextStop.addEventListener(
  'click',
  () => {
    if (paused) return
    stop++
    if (stop < stops.length) visit(stops[stop][0], true)
    else visit('hall')
  },
  events
)
const marker = document.createElement('i')
destinations.append(marker)
const modes: Mode[] = ['Walk', 'Plan', 'Foundations']
for (const name of modes) {
  const button = document.createElement('button')
  button.textContent = name
  button.addEventListener('click', () => setMode(name), events)
  tabs.append(button)
}
const inspectButton = document.createElement('button')
inspectButton.textContent = 'BIM'
inspectButton.title = 'Inspect the element at the crosshair (I)'
inspectButton.addEventListener('click', toggleInspector, events)
tabs.append(inspectButton)
const targets: (Bay & { label?: string })[] = [
  ...bays,
  { id: 'main', ...office },
  { id: 'pack', ...packing },
  ...portals,
]
const portalButtons = new Map<string, HTMLButtonElement>()
function labelPortal(button: HTMLButtonElement, name: string) {
  button.title = name
  button.setAttribute('aria-label', button.textContent + ' / ' + name)
}
for (const bay of targets) {
  const button = document.createElement('button')
  button.textContent =
    bay.id === 'main'
      ? 'Office'
      : bay.id === 'pack'
        ? 'P01'
        : bay.id.toUpperCase()
  if (bay.label) {
    labelPortal(button, bay.label)
    portalButtons.set(bay.id, button)
  } else {
    button.title =
      bay.id === 'main'
        ? 'Overseer’s office / Building project'
        : bay.id === 'pack'
          ? 'Packaging'
          : department(bay) + '  /  ' + bay.width + ' × ' + bay.depth + ' m'
  }
  button.addEventListener('click', () => visit(bay.id), events)
  destinations.append(button)
}
function updatePortal(pad: Portal, name?: string) {
  if (name !== undefined) renamePortal(portals, pad, name)
  fit.refreshSign(pad.id)
  const button = portalButtons.get(pad.id)
  if (button) labelPortal(button, pad.label)
  report()
  dirty = true
}
const editor = portalEditor(hud, canvas, updatePortal)
function openPortal(pad: Portal, enter: boolean) {
  held.clear()
  look.release()
  if (enter && !pad.linked && pad.destination) {
    play.portal(pad.destination, { ...view(), ...landing(pad.id) })
  } else if (play.projectPortal) {
    play.projectPortal({
      id: pad.id,
      name: pad.label,
      defaultName: pad.defaultLabel,
      destination: pad.destination,
      enter,
    })
  } else editor.open(pad)
}
function project(element: Element, x: number, y: number) {
  const p = new T.Vector3(x, 0, -y).project(overhead)
  if (element instanceof HTMLElement) {
    element.style.left = 50 + 50 * p.x + '%'
    element.style.top = 50 - 50 * p.y + '%'
  }
}
function resize() {
  const width = Math.max(1, canvas.clientWidth),
    height = Math.max(1, canvas.clientHeight)
  renderer.setPixelRatio(Math.min(1.6, window.devicePixelRatio, 2200 / width))
  renderer.setSize(width, height, false)
  eye.aspect = width / height
  eye.updateProjectionMatrix()
  const plan = mode === 'Plan'
  const span = hallWidth / 2 + (plan ? 5 : 13)
  const w = Math.max(
    span,
    (hallDepth / 2 + (plan ? 8 : 10 + hallWidth * 0.1)) * eye.aspect
  )
  overhead.left = -w
  overhead.right = w
  overhead.top = w / eye.aspect
  overhead.bottom = -overhead.top
  overhead.updateProjectionMatrix()
  overhead.updateMatrixWorld()
  if (mode === 'Plan') {
    project(marker, pose.x, pose.y)
    marker.style.transform =
      'translate(-50%, -50%) rotate(' + -pose.yaw + 'rad)'
    targets.forEach((bay, i) =>
      project(
        destinations.children[i + 1],
        bay.x + bay.width / 2,
        bay.y + bay.depth / 2
      )
    )
  }
  dirty = true
}

function report() {
  const station = stationAt(pose.x, pose.y)
  const bay = bays.find((b) => b.id === station)
  const pad = portalAt(pose.x, pose.y)
  const label =
    mode !== 'Walk'
      ? mode
      : bay
        ? department(bay) + ' / ' + bay.id.toUpperCase()
        : station
          ? 'Overseer’s office'
          : pad
            ? pad.label + ' / ' + pad.id.toUpperCase()
            : pose.x >= packing.x &&
                pose.x <= packing.x + packing.width &&
                pose.y >= packing.y &&
                pose.y <= packing.y + packing.depth
              ? 'Packaging / P01'
              : pose.x < 0 ||
                  pose.x > hallWidth ||
                  pose.y < 0 ||
                  pose.y > hallDepth
                ? pose.y < 0
                  ? 'Truck court'
                  : 'Site'
                : 'Warehouse 01'
  if (location !== label) {
    location = label
    play.location(label)
  }
  const message =
    mode === 'Foundations'
      ? 'Point to inspect   /   Scroll to zoom   /   Drag to pan'
      : mode === 'Plan'
        ? hallWidth +
          ' × ' +
          hallDepth +
          ' m   /   North ↑   /   Select a bay or portal to visit'
        : station
          ? 'E   /   Open ' +
            (station === 'main' ? 'building' : station.toUpperCase()) +
            ' project'
          : inspect
            ? 'I   /   Close inspector'
            : pad
              ? pad.linked || pad.destination
                ? 'Walk through to visit   /   E to edit ' + pad.label
                : play.projectPortal
                  ? 'E   /   Rename or link ' + pad.label
                  : 'E   /   Rename ' + pad.label + '   /   Not linked'
              : ''
  if (hint.textContent !== message) hint.textContent = message
}

const look = bindMouseLook(
  canvas,
  lifetime.signal,
  play.looking,
  (dx, dy) => {
    pose.yaw -= dx * 0.0023
    pose.pitch = T.MathUtils.clamp(pose.pitch - dy * 0.0023, -1.48, 1.48)
    dirty = true
  },
  () => {
    ray.setFromCamera(pointer.set(0, 0), eye)
    const hit = ray.intersectObject(guide.root, true)[0]
    if (
      hit &&
      hit.distance < 5 &&
      hit.distance <
        (ray.intersectObject(model.building, true)[0]?.distance ?? Infinity)
    ) {
      held.clear()
      look.release()
      play.chat(true)
    } else interact()
  },
  play.chat,
  () => mode === 'Walk' && !paused
)
function interact() {
  if (paused || mode !== 'Walk') return
  const id = stationAt(pose.x, pose.y)
  const pad = !inspect && portalAt(pose.x, pose.y)
  if (id) {
    look.release()
    held.clear()
    play.inspectBench(id)
  } else if (pad) openPortal(pad, false)
}
function setMode(next: Mode, focus = true) {
  if (paused) return
  editor.close()
  look.release()
  held.clear()
  mode = next
  const walking = next === 'Walk'
  const plan = next === 'Plan'
  const foundation = next === 'Foundations'
  if (!walking) inspect = false
  hud.dataset.view = mode
  destinations.hidden = !plan
  guide.root.visible = walking
  crew.root.visible = walking
  showTour()
  modes.forEach((name, index) =>
    tabs.children[index].setAttribute('aria-pressed', String(name === mode))
  )
  inspectButton.hidden = !walking
  inspectButton.setAttribute('aria-pressed', String(inspect))
  model.building.visible = fit.room.visible = env.site.visible = !foundation
  model.overhead.visible = fit.high.visible = env.cutaway.visible = walking
  grid.visible = foundation
  scene.background = foundation ? blueprint : sky
  scene.fog = walking ? haze : null
  renderer.shadowMap.needsUpdate = true
  overhead.zoom = 1
  overhead.up.set(0, 0, -1)
  if (plan) overhead.position.set(hallWidth / 2, 110, -hallDepth / 2)
  else overhead.position.set(hallWidth / 2 + 25, 86, 78 - hallDepth / 2)
  overhead.lookAt(hallWidth / 2, 0, -hallDepth / 2)
  resize()
  report()
  if (focus) canvas.focus({ preventScroll: true })
}
function toggleInspector() {
  if (mode !== 'Walk' || paused) return
  inspect = !inspect
  showTour()
  inspectButton.setAttribute('aria-pressed', String(inspect))
  canvas.focus({ preventScroll: true })
  report()
  dirty = true
}
function visit(id: string, guided = false) {
  if (paused) return
  if (!guided) stop = stops.length
  if (id === 'plan' || id === 'foundation')
    return setMode(id === 'plan' ? 'Plan' : 'Foundations')
  const next = id === 'droids' ? crew.lookout() : landing(id)
  if (!next) return
  pose = next
  guide.place(id === 'droids' ? { ...pose, yaw: -2.02 } : pose)
  setMode('Walk')
}

function inspectElement() {
  highlight.visible = false
  currentMember = ''
  if (inspect || mode === 'Foundations') {
    if (mode === 'Walk') pointer.set(0, 0)
    if (mode === 'Walk' || hovered) {
      ray.setFromCamera(pointer, mode === 'Walk' ? eye : overhead)
      const hit = ray.intersectObjects(
        mode === 'Walk'
          ? [model.building, model.overhead, model.foundations]
          : [model.foundations]
      )[0]
      if (
        hit &&
        hit.instanceId !== undefined &&
        hit.object instanceof T.InstancedMesh
      ) {
        const family = model.members.get(hit.object)
        if (family) {
          currentMember = family.id + '-' + (hit.instanceId + 1)
          hit.object.getMatrixAt(hit.instanceId, highlight.matrix)
          highlight.matrixWorldNeedsUpdate = true
          highlight.visible = true
          const numbers = family.elements[hit.instanceId].map((n) =>
            Number(n.toFixed(4))
          )
          info.textContent = [
            currentMember + '   /   ' + family.material,
            numbers.slice(3, 6).join(' × ') + ' m',
            'Centre   (' + numbers.slice(0, 3).join(', ') + ') m',
          ].join('\n')
          return
        }
      }
    }
    info.textContent = inspect
      ? 'Aim at a building element'
      : 'Substructure   /   12 × 24 m grid'
  } else info.textContent = ''
}
function view() {
  const station = stationAt(pose.x, pose.y)
  return {
    ...pose,
    mode,
    inspect,
    keeper: guide.view(),
    droids: crew.view(),
    tour: stop,
    station,
    portal: portalAt(pose.x, pose.y)?.id,
    portalCapacity,
    portals: portals.map(({ id, label, linked, destination }) => ({
      id,
      label,
      localProject: linked,
      destination,
    })),
    member: currentMember,
    bay: bays.find((b) => b.id === station),
  }
}
function syncView(saved: unknown) {
  if (!saved || typeof saved !== 'object') return
  const s = saved as Partial<ReturnType<typeof view>>
  if (
    typeof s.x !== 'number' ||
    typeof s.y !== 'number' ||
    typeof s.yaw !== 'number' ||
    typeof s.pitch !== 'number' ||
    !Number.isFinite(s.yaw) ||
    !Number.isFinite(s.pitch) ||
    !walkable(s.x, s.y, model.walls)
  )
    return
  pose = { x: s.x, y: s.y, yaw: s.yaw, pitch: s.pitch }
  guide.restore(pose, s.keeper)
  if (
    s.tour !== undefined &&
    Number.isInteger(s.tour) &&
    s.tour >= -1 &&
    s.tour <= stops.length
  )
    stop = s.tour
  inspect = s.inspect === true
  setMode(s.mode && modes.includes(s.mode) ? s.mode : 'Walk', false)
}
canvas.addEventListener(
  'keydown',
  (event) => {
    if (paused || event.ctrlKey || event.altKey || event.metaKey) return
    if (!event.repeat) {
      if (event.code === 'KeyP') setMode(mode === 'Plan' ? 'Walk' : 'Plan')
      if (event.code === 'KeyI') toggleInspector()
      if (event.code === 'KeyE') interact()
      if (mode === 'Walk') {
        if (event.code === 'KeyT') toggleTour()
        if (event.code === 'KeyG')
          guide.command(event.shiftKey ? 'salute' : 'wave', pose)
        if (event.code === 'KeyF')
          guide.command(guide.view().following ? 'stay' : 'follow', pose)
      }
      if (event.code === 'Escape' && mode !== 'Walk') setMode('Walk')
    }
    if (mode === 'Walk') held.add(event.code)
  },
  events
)
canvas.addEventListener('keyup', (e) => held.delete(e.code), events)
canvas.addEventListener('blur', () => held.clear(), events)
canvas.addEventListener(
  'pointerdown',
  (e) => {
    if (paused || mode !== 'Foundations') return
    drag = { x: e.clientX, y: e.clientY }
    canvas.setPointerCapture(e.pointerId)
  },
  events
)
canvas.addEventListener(
  'lostpointercapture',
  () => {
    drag = undefined
  },
  events
)
canvas.addEventListener(
  'pointermove',
  (e) => {
    if (paused || mode !== 'Foundations') return
    if (drag) {
      const scale = (2 * overhead.right) / canvas.clientWidth / overhead.zoom
      overhead.translateX((drag.x - e.clientX) * scale)
      overhead.translateY((e.clientY - drag.y) * scale)
      drag = { x: e.clientX, y: e.clientY }
    }
    pointer.set(
      (2 * e.offsetX) / canvas.clientWidth - 1,
      1 - (2 * e.offsetY) / canvas.clientHeight
    )
    hovered = dirty = true
  },
  events
)
canvas.addEventListener(
  'pointerleave',
  () => {
    hovered = false
    dirty = true
  },
  events
)
canvas.addEventListener(
  'wheel',
  (e) => {
    if (paused || mode !== 'Foundations') return
    e.preventDefault()
    overhead.zoom = T.MathUtils.clamp(
      overhead.zoom * Math.exp(-0.0018 * e.deltaY),
      0.6,
      15
    )
    overhead.updateProjectionMatrix()
    dirty = true
  },
  { ...events, passive: false }
)

function step(dt: number) {
  look.update(dt)
  if (!held.size) return
  const key = (code: string) => Number(held.has(code))
  const speed = key('ShiftLeft') || key('ShiftRight') ? 8 : 3.8
  const forward = key('KeyW') - key('KeyS')
  const right = key('KeyD') - key('KeyA')
  const dist = (dt * speed) / Math.max(1, Math.hypot(forward, right))
  pose.yaw += dt * 1.7 * (key('ArrowLeft') - key('ArrowRight'))
  pose.pitch = T.MathUtils.clamp(
    pose.pitch + dt * 1.4 * (key('ArrowUp') - key('ArrowDown')),
    -1.48,
    1.48
  )
  const c = Math.cos(pose.yaw),
    s = Math.sin(pose.yaw)
  const x = pose.x + dist * (c * right - s * forward)
  const y = pose.y + dist * (s * right + c * forward)
  const pad = portalAt(pose.x, pose.y)
  const previousX = pose.x
  if (walkable(x, pose.y, model.walls) && crew.clear(x, pose.y, pose))
    pose.x = x
  if (pad && crossesPortal(pad, previousX, pose.x, pose.y))
    openPortal(pad, true)
  if (walkable(pose.x, y, model.walls) && crew.clear(pose.x, y, pose))
    pose.y = y
  report()
  dirty = true
}
let last = performance.now()
let frame = 0
let ready = false
function draw(time: number) {
  const dt = Math.min(0.05, (time - last) / 1000)
  last = time
  const walking = !paused && mode === 'Walk'
  if (walking) step(dt)
  if (dirty) {
    eye.position.set(pose.x, 1.68 + grade(pose.x, pose.y), -pose.y)
    eye.rotation.set(pose.pitch, pose.yaw, 0, 'YXZ')
    eye.updateMatrixWorld()
    overhead.updateMatrixWorld()
    inspectElement()
  }
  if (walking || !ready) {
    guide.update(walking ? dt : 0, pose, eye.position)
    crew.update(walking ? dt : 0, pose, guide.view())
  }
  if (walking || dirty || !ready)
    renderer.render(scene, mode === 'Walk' ? eye : overhead)
  dirty = false
  if (!ready && guide.materialReady()) {
    ready = true
    play.ready()
  }
  frame = requestAnimationFrame(draw)
}
const observer = new ResizeObserver(resize)
observer.observe(canvas)
function close() {
  lifetime.abort()
  observer.disconnect()
  cancelAnimationFrame(frame)
  guide.dispose()
  const materials = new Set<T.Material>()
  scene.traverse((node) => {
    if (node instanceof T.Mesh || node instanceof T.Line) {
      node.geometry.dispose()
      if (node instanceof T.SkinnedMesh) node.skeleton.dispose()
      for (const mat of [node.material].flat()) materials.add(mat)
    }
    if (node instanceof T.InstancedMesh) node.dispose()
    if (node instanceof T.DirectionalLight) node.shadow.dispose()
  })
  for (const material of materials) {
    if ('map' in material && material.map instanceof T.Texture)
      material.map.dispose()
    material.dispose()
  }
  renderer.dispose()
}
setMode('Walk', false)
syncView(play.previousView)
play.attach({
  view,
  syncView,
  visit,
  portalIds: portals.map((pad) => pad.id),
  setPortal(id: string, linked: boolean, name?: string) {
    const pad = portals.find((p) => p.id === id)
    if (!pad || (pad.linked === linked && name === undefined)) return
    pad.linked = linked
    updatePortal(pad, name)
  },
  bench: { inspect: () => ({ following: guide.view().following }) },
  execute: (command: string) =>
    guide.command(command.trim().toLowerCase(), pose),
  close,
  resumeLook: () => look.start(),
  pause(value: boolean) {
    paused = value
    if (value) {
      editor.close()
      held.clear()
      look.release()
    } else canvas.focus({ preventScroll: true })
  },
})
draw(performance.now())
