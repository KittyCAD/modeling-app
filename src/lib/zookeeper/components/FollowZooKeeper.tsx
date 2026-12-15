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

function renderer(
  canvas: HTMLCanvasElement,
  { cameraFollow, delaySeconds }: FollowSession
) {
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
  let moved = -Infinity
  let dragging = false
  controls.addEventListener('start', () => {
    dragging = true
    cancelAnimationFrame(animation)
  })
  controls.addEventListener('end', () => {
    dragging = false
    moved = performance.now()
  })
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
      if (path !== frame.path) {
        cancelAnimationFrame(animation)
        path = frame.path
        moved = -Infinity
        controls.target.copy(center)
        camera.up.set(0, 1, 0)
        camera.position
          .copy(center)
          .addScaledVector(new Vector3(1, 0.75, 1).normalize(), distance)
        controls.update()
      }
      draw()
      const view = frame.camera
      if (
        !view ||
        !cameraFollow.value ||
        dragging ||
        performance.now() - moved < delaySeconds.value * 1000
      ) {
        return
      }
      cancelAnimationFrame(animation)
      const xyz = ([x, y, z]: number[]) => new Vector3(x, z, -y)
      const target = xyz(view.center).multiplyScalar(0.001)
      const eye = xyz(view.vantage).multiplyScalar(0.001)
      if (view.fit) {
        eye.sub(target).normalize().multiplyScalar(distance).add(center)
        target.copy(center)
      }
      const from = camera.position.clone()
      const pivot = controls.target.clone()
      const up = camera.up.clone()
      const start = performance.now()
      const tick = (now: number) => {
        if (!cameraFollow.value) {
          return
        }
        const t = Math.min(1, (now - start) / 400)
        const f = t * t * (3 - 2 * t)
        controls.target.lerpVectors(pivot, target, f)
        camera.position.lerpVectors(from, eye, f)
        camera.up.lerpVectors(up, xyz(view.up), f).normalize()
        camera.lookAt(controls.target)
        draw()
        if (t < 1) {
          animation = requestAnimationFrame(tick)
        }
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

function Preview({ frame, follow }: { frame: Display; follow: FollowSession }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const viewer = useRef<ReturnType<typeof renderer> | null>(null)
  useEffect(() => {
    if (!ref.current) {
      return
    }
    const instance = renderer(ref.current, follow)
    viewer.current = instance
    return () => instance.dispose()
  }, [follow])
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
  const { cameraFollow, delaySeconds } = follow
  const { kclManager } = useSingletons()
  const infra = kclManager.sceneInfra
  const controls = infra.camControls
  const path = useRef('')
  const moved = useRef(-Infinity)
  useEffect(() => {
    const renderer = infra.localRenderer
    const camera = controls.camera.clone()
    const target = controls.target.clone()
    const record = () => {
      moved.current = performance.now()
    }
    const canvas = controls.domElement
    canvas.addEventListener('wheel', record)
    canvas.addEventListener('pointerdown', record)
    canvas.addEventListener('pointerup', record)
    return () => {
      canvas.removeEventListener('wheel', record)
      canvas.removeEventListener('pointerdown', record)
      canvas.removeEventListener('pointerup', record)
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
    const switchedFile = path.current !== frame.path
    if (switchedFile) {
      path.current = frame.path
      moved.current = -Infinity
      controls.cancelZoomToFit()
    }
    const cameraIdle =
      !controls.isDragging &&
      performance.now() - moved.current >= delaySeconds.value * 1000
    if (!cameraIdle) return

    const view = frame.camera
    if (!view || !cameraFollow.value) {
      controls
        .zoomToFit({
          padding: 0.2,
          duration: 350,
          minScaleChange: switchedFile ? 0 : 0.15,
        })
        .catch(reportRejection)
      return
    }
    const fit = view.fit
    const target = new Vector3().fromArray(view.center)
    const eye = new Vector3().fromArray(view.vantage)
    const up = new Vector3().fromArray(view.up)
    const from = controls.camera.position.clone()
    const pivot = controls.target.clone()
    const oldUp = controls.camera.up.clone()
    if (fit) {
      eye
        .sub(target)
        .normalize()
        .multiplyScalar(from.distanceTo(pivot))
        .add(pivot)
      target.copy(pivot)
    }
    const start = performance.now()
    let animation = requestAnimationFrame(tick)
    function tick(now: number) {
      if (
        !cameraFollow.value ||
        controls.isDragging ||
        moved.current >= start
      ) {
        return
      }
      const t = Math.min(1, Math.max(0, (now - start) / 400))
      const f = t * t * (3 - 2 * t)
      controls
        .lookAt({
          center: pivot.clone().lerp(target, f),
          vantage: from.clone().lerp(eye, f),
          up: oldUp.clone().lerp(up, f).normalize(),
        })
        .catch(reportRejection)
      if (t < 1) {
        animation = requestAnimationFrame(tick)
      } else if (fit) {
        controls
          .zoomToFit({ padding: 0.2, duration: 300 })
          .catch(reportRejection)
      }
    }
    return () => cancelAnimationFrame(animation)
  }, [frame, controls, infra, cameraFollow, delaySeconds])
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
          <Preview frame={display.value} follow={follow} />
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
  const {
    cameraFollow,
    delaySeconds,
    display,
    following,
    notice,
    running,
    setFollow,
  } = follow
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
      {following.value && (
        <>
          <label>
            <input
              type="checkbox"
              checked={cameraFollow.value}
              onChange={(e) => {
                cameraFollow.value = e.target.checked
              }}
            />{' '}
            Follow ZooKeeper Camera
          </label>
          <label>
            Pause{' '}
            <input
              className="w-12 rounded bg-black/40 px-1"
              aria-label="Camera pause in seconds"
              type="number"
              min="0"
              value={delaySeconds.value}
              onChange={(e) => {
                delaySeconds.value = Math.max(0, Number(e.target.value))
              }}
            />{' '}
            s
          </label>
        </>
      )}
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
