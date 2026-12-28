import { StrictMode } from 'react'
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js'
import { ResponsesCard } from '@src/components/ExchangeCard'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Mesh, type OrthographicCamera, type Scene } from 'three'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import FieldView from '@src/lib/zookeeper/simulation/FieldView'
import { createResultView } from '@src/lib/zookeeper/simulation/meshViewport'

const release = vi.fn<(canvas: HTMLCanvasElement) => void>()
const draw = vi.fn<(scene: Scene, camera: OrthographicCamera) => void>()
vi.mock('three', async (original) => ({
  ...(await original<object>()),
  WebGLRenderer: class {
    constructor(private options: { canvas: HTMLCanvasElement }) {}
    forceContextLoss() {
      release(this.options.canvas)
    }
    render = draw
    setPixelRatio() {}
    setSize() {}
    dispose() {}
  },
}))

beforeEach(() => {
  release.mockClear()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    }
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
  draw.mockClear()
})

function renderedField() {
  const [scene, camera] = draw.mock.lastCall!
  const faces = scene.children.find(
    (child) => child instanceof Mesh && child.material.vertexColors
  )
  if (!(faces instanceof Mesh)) throw new Error('Missing colored surface')
  const wire = faces.children[0]
  if (!(wire instanceof Mesh)) throw new Error('Missing mesh overlay')
  expect(wire.material.wireframe).toBe(true)
  expect(wire.geometry).toBe(faces.geometry)
  return { faces, wire, camera }
}

it('blends an expanded OBJ surface without reloading it or changing the compact card', async () => {
  const data = new TextEncoder().encode(
    'v 0 0 0 1 0 0\nv 1 0 0 0 1 0\nv 0 1 0 0 0 1\nf 1 2 3'
  )
  const mesh = {
    name: 'velocity.obj',
    size: data.length,
    read: vi.fn(async () => data),
  }
  const props = { mesh, viewport: 'viewport', onFields: vi.fn() }
  const { rerender } = render(<FieldView {...props} />)
  const slider = await screen.findByRole('slider', {
    name: 'Wireframe to color',
  })
  const canvas = screen.getByLabelText(/Surface colors only/)
  expect(canvas.getAttribute('aria-label')).not.toContain('pin a reading')
  fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
  const { faces, wire } = renderedField()
  expect(faces.material.opacity).toBe(1)
  expect(wire.visible).toBe(false)
  fireEvent.change(slider, { target: { value: '25' } })
  expect(faces.material.opacity).toBe(0.25)
  expect(wire.visible).toBe(true)
  expect(wire.material.opacity).toBe(0.75)
  rerender(<FieldView {...props} onExpand={vi.fn()} />)
  expect(screen.queryByRole('slider')).toBeNull()
  expect(canvas.getAttribute('aria-label')).toContain('Click to expand')
  expect(faces.material.opacity).toBe(1)
  expect(wire.visible).toBe(false)
  expect(mesh.read).toHaveBeenCalledTimes(1)
})

it('keeps zoom, probe and section geometry while blending a volume field', () => {
  const probe = vi.fn()
  const canvas = document.createElement('canvas')
  canvas.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100)
  const view = createResultView(canvas, probe, () => false)
  const surface = {
    xyz: new Float32Array([-1, -1, 0, 1, -1, 0, 0, 1, 0]),
    triangles: new Uint32Array([0, 1, 2]),
    values: new Float32Array([1, 2, 3]),
    frame: { center: [0, 0, 0] as [number, number, number], radius: 1 },
  }
  view.show(surface, { min: 1, max: 3 })
  view.zoom(2)
  const { faces, wire, camera } = renderedField()
  const geometry = faces.geometry
  camera.updateMatrixWorld()
  const point = { button: 0, clientX: 50, clientY: 50 }
  fireEvent.pointerDown(canvas, point)
  fireEvent.pointerUp(canvas, point)
  expect(probe).toHaveBeenLastCalledWith(expect.any(Number), true)
  probe.mockClear()
  view.setColorPercent(0)
  expect(wire.visible).toBe(true)
  expect(wire.material.opacity).toBe(1)
  expect(faces.material.opacity).toBe(0)
  expect(faces.geometry).toBe(geometry)
  expect(camera.zoom).toBe(2)
  expect(probe).not.toHaveBeenCalled()
  view.show(surface, { min: 1, max: 3 })
  expect(wire.geometry).not.toBe(geometry)
  expect(wire.geometry).toBe(faces.geometry)
  expect(wire.visible).toBe(true)
  view.dispose()
})

it('keeps the same 3D surface while text streams and reloads a replacement file', async ({
  onTestFinished,
}) => {
  vi.stubGlobal('IntersectionObserver', undefined)
  const parse = vi.spyOn(OBJLoader.prototype, 'parse')
  onTestFinished(() => {
    parse.mockRestore()
  })
  const file = {
    name: 'velocity.obj',
    mimetype: 'model/obj',
    data: [
      ...new TextEncoder().encode(
        'v 0 0 0 1 0 0\nv 1 0 0 0 1 0\nv 0 1 0 0 0 1\nf 1 2 3'
      ),
    ],
    metadata: {
      export_format: 'obj',
      execution_job_id: crypto.randomUUID(),
      artifact_id: crypto.randomUUID(),
    },
  }
  const answer = (text: string, surface = file) => (
    <ResponsesCard
      isLastResponse
      items={[{ files: { files: [surface] } }]}
      deltasAggregated={text}
    />
  )
  const { rerender } = render(answer('The left'))
  await screen.findByText('Surface colors only')
  rerender(answer('The left outlet gets more water.'))
  await new Promise(requestAnimationFrame)
  expect(parse).toHaveBeenCalledTimes(1)
  rerender(answer('New result', { ...file, data: [...file.data, 10] }))
  await waitFor(() => expect(parse).toHaveBeenCalledTimes(2))
})

it('releases only the removed viewer’s WebGL context, including after a remount', () => {
  const mount = () =>
    render(
      <StrictMode>
        <FieldView viewport="viewport" onFields={vi.fn()} />
      </StrictMode>
    )
  const first = mount()
  const second = mount()
  expect(release).not.toHaveBeenCalled()
  const canvas = first.container.querySelector('canvas')
  first.unmount()
  expect(release).toHaveBeenCalledExactlyOnceWith(canvas)
  const next = mount()
  expect(release).toHaveBeenCalledTimes(1)
  next.unmount()
  expect(release).toHaveBeenCalledTimes(2)
  expect(release).not.toHaveBeenCalledWith(
    second.container.querySelector('canvas')
  )
  second.unmount()
  expect(release).toHaveBeenCalledTimes(3)
})
