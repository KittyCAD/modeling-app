import type { SceneInfra } from '@src/clientSideScene/sceneInfra'
import { useApp, useSingletons } from '@src/lib/boot'
import { reportRejection } from '@src/lib/trap'
import { useSignals } from '@preact/signals-react/runtime'
import type { Display, FollowSession } from '@src/lib/zookeeper/follow'
import { useEffect, useRef, useState } from 'react'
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
  infra,
}: {
  frame: Display
  follow: FollowSession
  infra: SceneInfra
}) {
  const controls = infra.camControls
  const path = useRef('')
  useEffect(() => {
    const renderer = infra.localRenderer
    const camera = controls.camera.clone()
    const target = controls.target.clone()
    return () => {
      controls.cancelZoomToFit()
      if (follow.handingOff.peek() && follow.following.peek()) {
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
      controls.zoomToFit({ padding: 0.2, duration: 350 }).catch(reportRejection)
    }
  }, [frame, controls, infra])
  return null
}

export function FollowZooKeeper({ follow }: { follow: FollowSession }) {
  const { kclManager } = useSingletons()
  return <FollowScenePreview follow={follow} infra={kclManager.sceneInfra} />
}

export function FollowScenePreview({
  follow,
  infra,
  localRenderer,
}: {
  follow: FollowSession
  infra: SceneInfra
  localRenderer?: boolean
}) {
  useSignals()
  const { settings } = useApp()
  const { display, following, running } = follow
  const settingsValues = settings.useSettings()
  const [local] = useState(
    () => settingsValues.modeling.useLocalRenderer.current
  )
  const enabled = following.value
  useEffect(() => {
    if (!enabled) infra.localRenderer?.clearRetainedFollowMesh()
  }, [enabled, infra])
  if (!enabled || !running.value || follow.stopping.value) return null
  return (
    <div className="pointer-events-none absolute inset-0 z-40">
      {display.value ? (
        (localRenderer ?? local) ? (
          <LocalPreview frame={display.value} follow={follow} infra={infra} />
        ) : (
          <Preview frame={display.value} />
        )
      ) : (
        <div
          data-testid="follow-zookeeper-waiting"
          aria-hidden="true"
          className="absolute inset-0 bg-ml-green/10 motion-safe:animate-pulse"
        />
      )}
    </div>
  )
}
