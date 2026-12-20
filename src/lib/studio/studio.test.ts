import { BoxGeometry, Color, Mesh } from 'three'
import {
  CubeRenderTarget,
  MeshStandardNodeMaterial,
  PMREMGenerator,
  type WebGPURenderer,
} from 'three/webgpu'
import { afterEach, expect, it, vi } from 'vitest'
import { Studio, type StudioRenderer } from '@src/lib/studio/studio'
import type { StudioScene } from '@src/lib/studio/scene'

afterEach(() => {
  vi.restoreAllMocks()
})

function fixture() {
  const studio = new Studio()
  const light = new CubeRenderTarget(1)
  const dispose = vi.spyOn(light, 'dispose')
  vi.spyOn(PMREMGenerator.prototype, 'fromScene').mockReturnValue(light)
  const container = document.createElement('div')
  const geometry = new BoxGeometry()
  const metal = new MeshStandardNodeMaterial({
    color: new Color(0.9, 0.9, 0.9),
    metalness: 1,
    roughness: 1,
  })
  const paint = new MeshStandardNodeMaterial({
    color: '#ec6025',
    roughness: 0.45,
    metalness: 0.2,
    opacity: 0.8,
    transparent: true,
  })
  const faces = [new Mesh(geometry, metal), new Mesh(geometry, paint)]
  let current: StudioScene | null = null
  const canvas = document.createElement('canvas')
  const blob = new Blob(['png'], { type: 'image/png' })
  const encode = vi.spyOn(canvas, 'toBlob').mockImplementation((cb) => cb(blob))
  const renderer: StudioRenderer = {
    getStudioView: () => ({
      renderer: {} as WebGPURenderer,
      faces,
      container,
      width: 600,
      height: 800,
    }),
    setStudioScene(scene) {
      current?.dispose()
      current = scene
    },
    readFrame(read, size, scene) {
      expect(size).toEqual({ width: 2880, height: 3840 })
      expect(scene?.environment).toBe(light.texture)
      return read(canvas)
    },
  }
  return {
    studio,
    renderer,
    current: () => current,
    container,
    geometry,
    metal,
    paint,
    dispose,
    encode,
    blob,
  }
}

it.each([0.7, 1])(
  'styles default gray at roughness %s and preserves authored finishes',
  (roughness) => {
    const f = fixture()
    f.metal.roughness = roughness
    const freeGeometry = vi.spyOn(f.geometry, 'dispose')
    f.studio.toggle(f.renderer)
    const [metal, paint] = f.current()!.children as Mesh[]
    expect(metal.geometry).toBe(f.geometry)
    expect(metal.material).toMatchObject({ roughness: 0.235, metalness: 0.92 })
    expect(f.metal).toMatchObject({ roughness, metalness: 1 })
    expect(paint.material).toMatchObject({
      color: f.paint.color,
      roughness: 0.45,
      metalness: 0.2,
      opacity: 0.8,
    })
    f.studio.toggle(f.renderer)
    expect(f.current()).toBeNull()
    expect(f.container.className).toBe('')
    expect(f.dispose).toHaveBeenCalledOnce()
    expect(freeGeometry).not.toHaveBeenCalled()
  }
)

it('captures at the viewport aspect and releases only temporary resources', async () => {
  const f = fixture()
  await expect(f.studio.capture(f.renderer)).resolves.toBe(f.blob)
  expect(f.encode).toHaveBeenCalledWith(expect.any(Function), 'image/png')
  expect(f.current()).toBeNull()
  expect(f.dispose).toHaveBeenCalledOnce()
  f.studio.toggle(f.renderer)
  const active = f.current()
  f.encode.mockImplementationOnce((cb) => cb(null))
  await expect(f.studio.capture(f.renderer)).rejects.toThrow('encode')
  expect(f.current()).toBe(active)
  expect(f.dispose).toHaveBeenCalledOnce()
  f.studio.dispose()
  expect(f.current()).toBeNull()
  expect(f.dispose).toHaveBeenCalledTimes(2)
})
