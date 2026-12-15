import { useApp, useSingletons } from '@src/lib/boot'
import { reportRejection } from '@src/lib/trap'
import { useSignals } from '@preact/signals-react/runtime'
import type { Display, FollowSession } from '@src/lib/zookeeper/follow'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  DirectionalLight,
  DoubleSide,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  Scene,
  Vector3,
  WebGLRenderer,
} from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'

function renderer(canvas: HTMLCanvasElement) {
  const gl = new WebGLRenderer({ canvas, antialias: true })
  gl.setClearColor(0x202125)
  gl.setPixelRatio(Math.min(2, devicePixelRatio))
  const scene = new Scene()
  const camera = new PerspectiveCamera(42)
  const controls = new OrbitControls(camera, canvas)
  const light = new DirectionalLight(0xffffff, 2)
  light.position.set(3, 5, 4)
  scene.add(light, new HemisphereLight(0xffffff, 0x757b8a, 1.8))
  const mesh = new Mesh(
    new BufferGeometry(),
    new MeshStandardMaterial({ color: 0xaeb7c2, side: DoubleSide })
  )
  scene.add(mesh)
  const draw = () => gl.render(scene, camera)
  const resize = () => {
    const { clientWidth: w, clientHeight: h } = canvas
    if (!w || !h) {
      return
    }
    gl.setSize(w, h, false)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    draw()
  }
  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  resize()
  let animation = 0
  controls.addEventListener('start', () => cancelAnimationFrame(animation))
  controls.addEventListener('change', draw)
  let path = ''
  return {
    show(frame: Display) {
      mesh.geometry.dispose()
      mesh.geometry = new BufferGeometry()
      mesh.geometry.setAttribute(
        'position',
        new BufferAttribute(frame.mesh.positions, 3)
      )
      mesh.geometry.setAttribute(
        'normal',
        new BufferAttribute(frame.mesh.normals, 3)
      )
      const box = new Box3().setFromObject(mesh)
      if (box.isEmpty()) {
        return
      }
      const center = box.getCenter(new Vector3())
      const distance =
        (Math.max(box.getSize(new Vector3()).length(), 0.001) * 1.55) /
        Math.min(1, camera.aspect)
      camera.near = distance / 10000
      camera.far = distance * 1000
      camera.updateProjectionMatrix()
      if (path === frame.path) {
        draw()
        return
      }

      cancelAnimationFrame(animation)
      const firstPreview = path === ''
      path = frame.path
      const from = camera.position.clone()
      const pivot = controls.target.clone()
      const direction = firstPreview
        ? new Vector3(1, 0.75, 1).normalize()
        : from.clone().sub(pivot).normalize()
      const eye = center.clone().addScaledVector(direction, distance)

      if (firstPreview) {
        controls.target.copy(center)
        camera.position.copy(eye)
        controls.update()
        draw()
        return
      }

      const start = performance.now()
      const tick = (now: number) => {
        const t = Math.min(1, (now - start) / 350)
        const f = t * t * (3 - 2 * t)
        controls.target.lerpVectors(pivot, center, f)
        camera.position.lerpVectors(from, eye, f)
        controls.update()
        draw()
        if (t < 1) animation = requestAnimationFrame(tick)
      }
      animation = requestAnimationFrame(tick)
    },
    dispose() {
      cancelAnimationFrame(animation)
      observer.disconnect()
      controls.dispose()
      mesh.geometry.dispose()
      mesh.material.dispose()
      gl.dispose()
    },
  }
}

function Preview({ frame }: { frame: Display }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const viewer = useRef<ReturnType<typeof renderer> | null>(null)
  useEffect(() => {
    if (!ref.current) {
      return
    }
    const instance = renderer(ref.current)
    viewer.current = instance
    return () => instance.dispose()
  }, [])
  useEffect(() => viewer.current?.show(frame), [frame])
  return (
    <canvas
      ref={ref}
      className="pointer-events-auto absolute inset-0 h-full w-full"
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      aria-label="ZooKeeper preview"
    />
  )
}

function LocalPreview({
  frame,
  follow,
}: {
  frame: Display
  follow: FollowSession
}) {
  const { kclManager } = useSingletons()
  const infra = kclManager.sceneInfra
  const controls = infra.camControls
  const path = useRef('')
  useEffect(() => {
    const renderer = infra.localRenderer
    const camera = controls.camera.clone()
    const target = controls.target.clone()
    return () => {
      controls.cancelZoomToFit()
      if (follow.handingOff.peek()) {
        renderer?.retainFollowMeshUntilReplacement()
        return
      }
      renderer?.setFollowMesh(null)
      controls.target.copy(target)
      controls.camera.position.copy(camera.position)
      controls.camera.up.copy(camera.up)
      controls.camera.quaternion.copy(camera.quaternion)
      controls.camera.zoom = camera.zoom
      controls.camera.updateProjectionMatrix()
      controls.onCameraChange()
    }
  }, [infra, controls, follow])
  useEffect(() => {
    const renderer = infra.localRenderer
    if (!renderer) {
      return
    }
    renderer.setFollowMesh(frame.mesh)
    console.info(
      '[Follow preview] displayed',
      frame.path,
      frame.progressive ? 'partial' : 'completed'
    )
    if (path.current !== frame.path) {
      path.current = frame.path
      controls.cancelZoomToFit()
      controls
        .zoomToFit({ padding: 0.2, duration: 350 })
        .catch(reportRejection)
    }
  }, [frame, controls, infra])
  return null
}

export function FollowZooKeeper({ follow }: { follow: FollowSession }) {
  useSignals()
  const { settings } = useApp()
  const { display, following, running } = follow
  const settingsValues = settings.useSettings()
  const [local] = useState(
    () => settingsValues.modeling.useLocalRenderer.current
  )
  if (!following.value || !running.value) return null
  return (
    <div className="pointer-events-none absolute inset-0 z-40">
      {display.value ? (
        local ? (
          <LocalPreview frame={display.value} follow={follow} />
        ) : (
          <Preview frame={display.value} />
        )
      ) : (
        <div
          data-testid="follow-zookeeper-waiting"
          aria-hidden="true"
          className="absolute inset-0 bg-violet-400/10 motion-safe:animate-pulse"
        />
      )}
    </div>
  )
}

export function FollowZooKeeperControls({ follow }: { follow: FollowSession }) {
  useSignals()
  const { kclManager } = useSingletons()
  const panel = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const element = panel.current
    const zone = element?.closest(
      '[data-engine-scene-view-extension-zone="top"]'
    )
    if (!element || !zone) return
    const observer = new ResizeObserver(update)
    function update() {
      const toolbar = zone?.querySelector('[data-testid="toolbar"]')
      const overlay = element?.offsetParent
      if (toolbar && overlay && element) {
        element.style.top = `${toolbar.getBoundingClientRect().bottom - overlay.getBoundingClientRect().top + 8}px`
        observer.observe(toolbar)
      }
    }
    const mutation = new MutationObserver(update)
    mutation.observe(zone, { childList: true, subtree: true })
    observer.observe(zone)
    update()
    return () => {
      observer.disconnect()
      mutation.disconnect()
    }
  }, [])
  const { display, following, notice, running, setFollow } = follow
  const active = following.value && running.value
  return (
    <div
      ref={panel}
      className="pointer-events-auto absolute top-2 left-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border px-3 py-2 text-xs text-white shadow-md"
      style={{
        background: active ? '#503387' : '#28282c',
        transition: 'background 250ms',
        width: 'max-content',
        maxWidth: 'calc(100% - 1.5rem)',
        accentColor: '#a78bfa',
      }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <label>
        <input
          type="checkbox"
          checked={following.value}
          onChange={(e) => {
            if (!e.target.checked && follow.handingOff.peek()) {
              kclManager.sceneInfra.localRenderer?.setFollowMesh(null)
            }
            setFollow(e.target.checked)
          }}
        />{' '}
        Follow ZooKeeper
      </label>
      {active && (
        <span className="w-full truncate">
          {notice.value ||
            (display.value?.progressive
              ? `Building ${display.value.path}…`
              : display.value?.path) ||
            'Waiting for the first preview…'}
        </span>
      )}
    </div>
  )
}
