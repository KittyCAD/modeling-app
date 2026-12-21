import { BoxGeometry, Color, Mesh, PerspectiveCamera } from 'three'
import {
  CubeRenderTarget,
  MeshStandardNodeMaterial,
  PMREMGenerator,
  type WebGPURenderer,
} from 'three/webgpu'
import { afterEach, expect, it, vi } from 'vitest'
import type { KITTYCAD_GLTF_BREP } from '@src/clientSideScene/localRenderer/KITTYCAD_GLTF'
import * as directional from '@src/lib/studio/directional'
import { matchFinishes } from '@src/lib/studio/geometry'
import { Studio, type StudioRenderer } from '@src/lib/studio/studio'
import type { StudioScene } from '@src/lib/studio/scene'

afterEach(() => {
  vi.restoreAllMocks()
})

function fixture(device?: GPUDevice) {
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
  const camera = new PerspectiveCamera()
  const exportModel = vi.fn(async () => [])
  const renderer: StudioRenderer = {
    getStudioView: () => ({
      renderer: {} as WebGPURenderer,
      device,
      faces,
      sourceFaces: faces,
      camera,
      exportModel,
      container,
      width: 600,
      height: 800,
    }),
    setStudioScene(scene) {
      current?.dispose()
      current = scene
    },
    readFrame(read, size, frame) {
      expect(size).toEqual({ width: 3840, height: 5120 })
      expect(frame?.camera).not.toBe(camera)
      expect(frame?.camera.position.x).toBe(0)
      expect(frame?.scene.environment).toBe(light.texture)
      return read(canvas)
    },
  }
  return {
    studio,
    camera,
    exportModel,
    renderer,
    canvas,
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

it('matches split faces across reordered solids and rejects missing or mixed finishes', () => {
  const { metal, paint } = fixture()
  const faces = [new Mesh(undefined, metal), new Mesh(undefined, paint)]
  faces.forEach((face, index) => {
    face.userData = {
      faceUuid: String(index),
      bodyMeshIndex: index,
      materialIndex: index,
    }
  })
  const brep: KITTYCAD_GLTF_BREP = {
    solids: [1, 0].map((mesh) => ({
      mesh,
      shells: [[1 - mesh, 1]],
      extras: { KITTYCAD: { material: mesh } },
    })),
    shells: [
      {
        faces: [
          [0, 1],
          [1, 1],
        ],
      },
      { faces: [[2, 1]] },
    ],
    faces: ['0', '0', '1'].map((uuid) => ({
      surface: [0, 1],
      loops: [],
      extras: { KITTYCAD: { uuid } },
    })),
    loops: [],
    edges: [],
    vertices: [],
    surfaces: [],
    curves3D: [],
  }
  const mapped = matchFinishes(brep, faces)
  expect(mapped?.get(0)).toBe(paint)
  expect(mapped?.get(1)).toBe(metal)
  brep.faces[1].extras.KITTYCAD.uuid = 'missing'
  expect(matchFinishes(brep, faces)).toBeUndefined()
  brep.faces[1].extras.KITTYCAD.uuid = '1'
  expect(matchFinishes(brep, faces)).toBeUndefined()
})

it('drops a stale frame if the model changes while waiting for geometry', async () => {
  const f = fixture()
  const read = vi.spyOn(f.renderer, 'readFrame')
  const capture = f.studio.capture(f.renderer)
  f.renderer.getStudioView = () => null
  await expect(capture).rejects.toThrow('model changed')
  expect(read).not.toHaveBeenCalled()
})

it('traces only the still, freezes the camera and leaves the preview active', async () => {
  const f = fixture({} as GPUDevice)
  const read = vi.spyOn(f.renderer, 'readFrame')
  const trace = vi
    .spyOn(directional, 'renderDirectional')
    .mockResolvedValue(f.canvas)
  f.studio.toggle(f.renderer)
  const preview = f.current()
  expect(trace).not.toHaveBeenCalled()
  const capture = f.studio.capture(f.renderer)
  f.camera.position.x = 42
  await expect(capture).resolves.toBe(f.blob)
  expect(trace.mock.calls[0][2].position.x).toBe(0)
  expect(trace.mock.calls[0][3]).toEqual({ width: 3840, height: 5120 })
  expect(read).not.toHaveBeenCalled()
  expect(f.current()).toBe(preview)
  f.studio.dispose()
})

it('uses raster export if unsupported but drops a cancelled trace without retrying', async () => {
  const f = fixture({} as GPUDevice)
  const read = vi.spyOn(f.renderer, 'readFrame')
  const trace = vi
    .spyOn(directional, 'renderDirectional')
    .mockResolvedValue(undefined)
  await expect(f.studio.capture(f.renderer)).resolves.toBe(f.blob)
  expect(trace).toHaveBeenCalledOnce()
  expect(read).toHaveBeenCalledOnce()
  trace.mockImplementationOnce(
    async (_device, _faces, _camera, _size, cancelled) => {
      f.renderer.getStudioView = () => null
      expect(cancelled()).toBe(true)
      return undefined
    }
  )
  await expect(f.studio.capture(f.renderer)).rejects.toThrow('model changed')
  expect(read).toHaveBeenCalledOnce()
})

it('captures at the viewport aspect and releases only temporary resources', async () => {
  const f = fixture()
  const capture = f.studio.capture(f.renderer)
  f.camera.position.x = 10
  await expect(capture).resolves.toBe(f.blob)
  f.camera.position.x = 0
  expect(f.exportModel).toHaveBeenCalledWith(
    expect.objectContaining({
      tessellation: { mode: 'accurate' },
      extras: ['geometry_uuids'],
    })
  )
  expect(f.encode).toHaveBeenCalledWith(expect.any(Function), 'image/png')
  expect(f.current()).toBeNull()
  expect(f.dispose).toHaveBeenCalledOnce()
  f.studio.toggle(f.renderer)
  const active = f.current()
  f.encode.mockImplementationOnce((cb) => cb(null))
  await expect(f.studio.capture(f.renderer)).rejects.toThrow('encode')
  expect(f.current()).toBe(active)
  expect(f.dispose).toHaveBeenCalledTimes(2)
  f.studio.dispose()
  expect(f.current()).toBeNull()
  expect(f.dispose).toHaveBeenCalledTimes(3)
})
