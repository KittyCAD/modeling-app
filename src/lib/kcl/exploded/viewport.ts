import { reportRejection } from '@src/lib/trap'
import type { ReadonlySignal } from '@preact/signals-core'
import type { LocalRendererPreferences } from '@src/lib/kcl/scene/presentationPreferences'
import { createExplodedRenderer } from '@src/lib/kcl/exploded/explodedRenderer'
import {
  ExplodedAssembly,
  startPartOrbit,
  type PartModel,
} from '@src/lib/kcl/exploded/explosion'
import {
  centerMatrix,
  installGeometry,
  type PartMembership,
} from '@src/lib/kcl/exploded/geometry'
import type {
  AssemblyGraph,
  AssemblyModule,
} from '@src/lib/kcl/assemblyMap/importGraph'
import {
  Group,
  Matrix4,
  Quaternion,
  type Object3D,
  OrthographicCamera,
  Scene,
  Vector3,
} from 'three'

export type Navigation = {
  trail: string[]
  parts: string[]
  back: boolean
  canExpand: boolean
}

export function assemblyPixelRatio(
  width: number,
  height: number,
  devicePixelRatio: number,
  maxTextureDimension: number
) {
  // The HDR and multisample targets each allocate a full-size buffer per Area.
  const maxPixels = 4096 * 4096
  return Math.min(
    2,
    devicePixelRatio,
    maxTextureDimension / Math.max(width, height),
    Math.sqrt(maxPixels / (width * height))
  )
}

export async function createAssemblyViewport(
  host: HTMLDivElement,
  graph: AssemblyGraph,
  onHover: (node?: AssemblyModule) => void,
  onNavigate: (state: Navigation) => void,
  preferences: ReadonlySignal<LocalRendererPreferences>,
  signal: AbortSignal,
  title: (path: string) => string
) {
  const overlay = document.createElement('canvas')
  const ink = overlay.getContext('2d')!
  const scene = new Scene()
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 5000)
  camera.position.z = 2500
  // Modeling's isometric camera, expressed as a model rotation in glTF's Y-up frame.
  const isometric = new Quaternion()
    .setFromRotationMatrix(
      new Matrix4().lookAt(
        new Vector3(1, 1, 1),
        new Vector3(),
        new Vector3(0, 1, 0)
      )
    )
    .invert()
  const models = new Map<AssemblyModule, PartModel>()
  const nodesForOwners = new Map<Object3D, AssemblyModule>()
  const childrenByNode = new Map<AssemblyModule, AssemblyModule[]>()
  const explosion = new ExplodedAssembly(graph.modules.get(graph.root)!, models)
  let bundle: Awaited<ReturnType<typeof installGeometry>> | undefined
  let width = 0,
    height = 0,
    scale = 1
  let dirty = true,
    disposed = false
  const graphics = await createExplodedRenderer(
    scene,
    preferences,
    () => {
      dirty = true
    },
    signal
  )
  const { renderer } = graphics
  let hovered: AssemblyModule | undefined
  let drag:
    | {
        id: number
        x: number
        y: number
        startX: number
        startY: number
        moved: boolean
        node: AssemblyModule
        orbit: (dx: number, dy: number) => void
      }
    | undefined
  const fitCamera = () => {
    scale = explosion.fitScale(width, height)
    camera.left = -width / (2 * scale)
    camera.right = -camera.left
    camera.top = height / (2 * scale)
    camera.bottom = -camera.top
    camera.updateProjectionMatrix()
  }
  const resize = () => {
    width = host.clientWidth
    height = host.clientHeight
    if (!width || !height) return
    const dpr = assemblyPixelRatio(
      width,
      height,
      window.devicePixelRatio || 1,
      graphics.maxTextureDimension
    )
    renderer.setDrawingBufferSize(width, height, dpr)
    overlay.width = renderer.domElement.width
    overlay.height = renderer.domElement.height
    ink.setTransform(dpr, 0, 0, dpr, 0, 0)
    dirty = true
  }
  const hit = (x: number, y: number) => {
    let nearest: AssemblyModule | undefined,
      distance = Infinity
    if (explosion.moving) return
    for (const [node, object] of explosion.poses) {
      const cx = width / 2 + object.position.x * scale
      const cy = height / 2 - object.position.y * scale
      const radius = Math.max(
        8,
        ((models.get(node)?.span ?? 1) * object.scale.x * scale) / 2
      )
      const d = Math.hypot(x - cx, y - cy)
      if (
        (d <= radius ||
          (Math.abs(x - cx) < Math.max(38, radius) &&
            Math.abs(y - cy - radius - 10) < 12)) &&
        d < distance
      ) {
        nearest = node
        distance = d
      }
    }
    return nearest
  }
  const position = (event: MouseEvent) => {
    const rect = host.getBoundingClientRect()
    return { x: event.clientX - rect.left, y: event.clientY - rect.top }
  }
  const setHover = (node?: AssemblyModule) => {
    if (hovered === node) return
    hovered = node
    host.style.cursor = node ? 'grab' : 'default'
    onHover(node)
    dirty = true
  }
  function notifyNavigation() {
    onNavigate({
      trail: [...new Set(explosion.trail.map((n) => n.path))],
      back: !!explosion.steps.length,
      canExpand: !!childrenByNode.get(graph.modules.get(graph.root)!)?.length,
      parts: [...explosion.poses.keys()].map((n) => n.path),
    })
  }
  function openNode(node: AssemblyModule) {
    if (explosion.moving || !explosion.poses.has(node)) return
    const children = childrenByNode.get(node) ?? []
    if (!explosion.open(node, children, performance.now())) return
    setHover()
    dirty = true
    notifyNavigation()
  }
  function back(path?: string) {
    const ancestor = explosion.trail.find((node) => node.path === path)
    if (path !== undefined && !ancestor) return
    if (!explosion.back(performance.now(), ancestor)) return
    setHover()
    dirty = true
    notifyNavigation()
  }
  const events = new AbortController()
  const options = { signal: events.signal }
  host.addEventListener(
    'wheel',
    (event) => {
      if (event.ctrlKey || event.metaKey) event.preventDefault()
    },
    { ...options, passive: false }
  )
  host.addEventListener(
    'pointerdown',
    (event) => {
      if (event.button !== 0 || drag) return
      const { x, y } = position(event)
      const node = hit(x, y)
      setHover(node)
      if (!node) return
      const model = explosion.poses.get(node)!
      drag = {
        id: event.pointerId,
        x,
        y,
        startX: x,
        startY: y,
        moved: false,
        node,
        orbit: startPartOrbit(model, host),
      }
      host.focus({ preventScroll: true })
      host.setPointerCapture(event.pointerId)
      host.style.cursor = 'grabbing'
    },
    options
  )
  host.addEventListener(
    'pointermove',
    (event) => {
      const { x, y } = position(event)
      if (!drag) return setHover(hit(x, y))
      if (drag.id !== event.pointerId) return
      if (!drag.moved && Math.hypot(x - drag.startX, y - drag.startY) < 4)
        return
      drag.moved = true
      drag.orbit(x - drag.x, y - drag.y)
      dirty = true
      drag.x = x
      drag.y = y
    },
    options
  )
  host.addEventListener(
    'pointerup',
    (event) => {
      if (!drag || drag.id !== event.pointerId || drag.moved) return
      openNode(drag.node)
    },
    options
  )
  host.addEventListener(
    'keydown',
    (event) => {
      if (
        !drag &&
        !explosion.moving &&
        !event.altKey &&
        !event.metaKey &&
        !event.ctrlKey
      ) {
        const node =
          hovered ??
          (explosion.poses.size === 1
            ? explosion.poses.keys().next().value
            : undefined)
        const part = node && explosion.poses.get(node)
        const x =
          Number(event.key === 'ArrowRight') - Number(event.key === 'ArrowLeft')
        const y =
          Number(event.key === 'ArrowDown') - Number(event.key === 'ArrowUp')
        if (part && (x || y)) {
          event.preventDefault()
          event.stopPropagation()
          startPartOrbit(part, host)((x * width) / 24, (y * height) / 18)
          dirty = true
          return
        }
      }
      if (event.key === 'Escape' && explosion.steps.length) {
        event.preventDefault()
        event.stopPropagation()
        back()
      }
    },
    options
  )
  host.addEventListener(
    'lostpointercapture',
    () => {
      drag = undefined
      host.style.cursor = hovered ? 'grab' : 'default'
    },
    options
  )
  host.addEventListener(
    'pointerleave',
    () => {
      if (!drag) setHover()
    },
    options
  )
  function drawMap() {
    const color = getComputedStyle(host).color
    ink.clearRect(0, 0, width, height)
    ink.fillStyle = color
    if (!explosion.steps.length || explosion.moving) return
    ink.textAlign = 'center'
    ink.font = '13px system-ui'
    for (const [node, object] of explosion.poses) {
      const radius =
        ((models.get(node)?.span ?? 0) * object.scale.x * scale) / 2
      if (radius < 4) continue
      const x = width / 2 + object.position.x * scale
      const y = height / 2 - object.position.y * scale + radius + 14
      ink.fillText(
        title(node.path),
        x,
        y,
        Math.max(84, Math.min(250, radius * 2 + 8))
      )
    }
  }
  const observer = new ResizeObserver(resize)
  host.replaceChildren(renderer.domElement, overlay)
  observer.observe(host)
  resize()
  const renderFrame = (now: number) => {
    if (document.hidden || !host.isConnected || !width || !height) return
    if (explosion.moving) {
      const reduceMotion =
        document.documentElement.hasAttribute('data-reduce-motion') ||
        window.matchMedia('(prefers-reduced-motion: reduce)').matches
      explosion.advance(reduceMotion ? Infinity : now)
      dirty = true
      if (!explosion.moving) notifyNavigation()
    }
    if (!dirty) return
    dirty = false
    fitCamera()
    drawMap()
    graphics.bounds.makeEmpty()
    bundle?.update(
      (owner) => explosion.poses.get(nodesForOwners.get(owner)!),
      graphics.bounds,
      preferences.peek().highlightEdges
    )
    graphics.render(camera)
  }
  return {
    setActive(active: boolean) {
      dirty = true
      Promise.resolve(
        renderer.setAnimationLoop(active ? renderFrame : null)
      ).catch(reportRejection)
    },
    back,
    open: (path: string) => {
      const node = [...explosion.poses.keys()].find(
        (part) => part.path === path
      )
      if (node) openNode(node)
    },
    async display(
      bytes: Uint8Array,
      members: PartMembership,
      loadSignal: AbortSignal
    ) {
      bundle = await installGeometry(
        bytes,
        graph,
        members,
        scene,
        (part, bounds) => {
          const node = part.module
          childrenByNode.set(
            node,
            part.children.map((child) => child.module)
          )
          const owner = new Group()
          owner.quaternion.copy(isometric)
          owner.userData.center = centerMatrix(bounds)
          models.set(node, {
            owner,
            span: bounds.getSize(new Vector3()).length() || 1,
            center: bounds.getCenter(new Vector3()),
          })
          nodesForOwners.set(owner, node)
          return owner
        },
        () => !disposed && !loadSignal.aborted,
        graphics.loader
      )
      if (!loadSignal.aborted) {
        explosion.showRoot()
        notifyNavigation()
        dirty = true
      }
      return explosion.poses.size > 0
    },
    dispose() {
      disposed = true
      events.abort()
      observer.disconnect()
      Promise.resolve(renderer.setAnimationLoop(null)).catch(reportRejection)
      bundle?.dispose()
      graphics.dispose()
      renderer.domElement.remove()
      overlay.remove()
    },
  }
}
