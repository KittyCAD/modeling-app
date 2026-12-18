import { useEffect, useRef, useState } from 'react'
import {
  AmbientLight,
  Box3,
  DirectionalLight,
  EdgesGeometry,
  Group,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshLambertMaterial,
  OrthographicCamera,
  Scene,
  Vector3,
  WebGLRenderer,
} from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { CustomIcon } from '@src/components/CustomIcon'
import type { ChatExample } from '@src/lib/home/chatExamples'

type Model = Pick<ChatExample, 'name' | 'color' | 'geometry'>

function createViewer(
  canvas: HTMLCanvasElement,
  context: WebGL2RenderingContext,
  initialZoom: number
) {
  const renderer = new WebGLRenderer({ canvas, context })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
  const scene = new Scene()
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 20)
  camera.zoom = initialZoom
  camera.up.set(0, 0, 1)
  camera.position.set(4, -5, 4.3)
  const controls = new OrbitControls(camera, canvas)
  controls.enablePan = false
  controls.minZoom = 0.5
  controls.maxZoom = 4
  const model = new Group()
  const material = new MeshLambertMaterial({
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  })
  const edge = new LineBasicMaterial({
    color: 0x243746,
    transparent: true,
    opacity: 0.5,
  })
  const light = new DirectionalLight(0xffffff, 1.65)
  light.position.set(0.1, -0.5, 1)
  scene.add(model, new AmbientLight(0xffffff, 1.35), light)

  const render = () => renderer.render(scene, camera)
  controls.addEventListener('change', render)
  // Resize the drawing buffer after the observer's layout pass.
  let frame: number | undefined
  function resizeBuffer() {
    frame = undefined
    const { clientWidth: width, clientHeight: height } = canvas
    if (!width || !height) return
    const scale = 0.57 / Math.min(width, height)
    camera.right = width * scale
    camera.left = -camera.right
    camera.top = height * scale
    camera.bottom = -camera.top
    camera.updateProjectionMatrix()
    renderer.setSize(width, height, false)
    render()
  }
  const resize = new ResizeObserver(() => {
    frame ??= requestAnimationFrame(resizeBuffer)
  })
  resize.observe(canvas)

  function clearModel() {
    for (const part of model.children) {
      if (part instanceof Mesh || part instanceof LineSegments)
        part.geometry.dispose()
    }
    model.clear()
  }

  return {
    show(example: Model, preserveView: boolean) {
      clearModel()
      material.color.setHex(example.color)
      const bounds = new Box3()
      for (const geometry of example.geometry()) {
        geometry.computeBoundingBox()
        if (geometry.boundingBox) bounds.union(geometry.boundingBox)
        model.add(
          new Mesh(geometry, material),
          new LineSegments(new EdgesGeometry(geometry, 25), edge)
        )
      }
      const scale = 1 / bounds.getSize(new Vector3()).length()
      model.scale.setScalar(scale)
      bounds.getCenter(model.position).multiplyScalar(-scale)
      if (!preserveView) controls.reset()
      render()
    },
    reset: () => controls.reset(),
    dispose() {
      resize.disconnect()
      if (frame !== undefined) cancelAnimationFrame(frame)
      controls.removeEventListener('change', render)
      controls.dispose()
      clearModel()
      material.dispose()
      edge.dispose()
      renderer.dispose()
    },
  }
}

export function SampleViewer({
  example,
  title = 'Viewer',
  preserveView = false,
  initialZoom = 1,
}: {
  example: Model
  title?: string
  preserveView?: boolean
  initialZoom?: number
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const viewer = useRef<ReturnType<typeof createViewer> | null>(null)
  const [unavailable, setUnavailable] = useState(false)
  useEffect(() => {
    const node = canvas.current
    if (!node) return
    const context =
      typeof WebGL2RenderingContext !== 'undefined' &&
      node.getContext('webgl2', { antialias: true, alpha: true })
    if (!context) {
      setUnavailable(true)
      return
    }
    viewer.current = createViewer(node, context, initialZoom)
    return () => {
      viewer.current?.dispose()
      viewer.current = null
    }
  }, [initialZoom])
  useEffect(
    () => viewer.current?.show(example, preserveView),
    [example, preserveView, initialZoom]
  )

  return (
    <div className="flex h-full min-h-0 flex-col border-l b-4">
      <div className="flex h-10 shrink-0 items-center justify-between border-b b-4 px-3">
        <strong>{title}</strong>
        <button
          type="button"
          aria-label="Reset view"
          title="Reset view"
          disabled={unavailable}
          className="m-0 rounded border-0 bg-transparent p-1 text-2 hover:bg-2 focus-visible:outline focus-visible:outline-primary"
          onClick={() => viewer.current?.reset()}
        >
          <CustomIcon name="refresh" aria-hidden className="h-4 w-4" />
        </button>
      </div>
      {unavailable ? (
        <p className="m-auto p-3 text-center text-sm text-2">
          WebGL is unavailable. Cannot display {example.name}.
        </p>
      ) : (
        <canvas
          ref={canvas}
          role="img"
          aria-label={`3D preview of ${example.name}`}
          title="Drag to rotate, scroll to zoom"
          className="block min-h-0 w-full flex-1 cursor-grab active:cursor-grabbing"
        />
      )}
    </div>
  )
}
