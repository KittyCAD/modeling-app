import { BoxGeometry, Color, Group, Mesh, PerspectiveCamera } from 'three'
import {
  CubeRenderTarget,
  MeshStandardNodeMaterial,
  PMREMGenerator,
  type WebGPURenderer,
} from 'three/webgpu'
import { afterEach, expect, it, vi } from 'vitest'
import type { KITTYCAD_GLTF_BREP } from '@src/clientSideScene/localRenderer/KITTYCAD_GLTF'
import * as pathTrace from '@src/lib/studio/pathTrace'
import { matchSolids } from '@src/lib/studio/geometry'
import {
  backgrounds,
  defaultAppearance,
  finishes,
} from '@src/lib/studio/appearance'
import {
  resolutionError,
  Studio,
  type StudioRenderer,
} from '@src/lib/studio/studio'
import { StudioScene } from '@src/lib/studio/scene'

afterEach(() => {
  vi.restoreAllMocks()
})

function fixture(device?: GPUDevice) {
  const studio = new Studio()
  const light = new CubeRenderTarget(1)
  const dispose = vi.spyOn(light, 'dispose')
  const bake = vi
    .spyOn(PMREMGenerator.prototype, 'fromScene')
    .mockReturnValue(light)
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
    subscribeFrames: vi.fn(() => () => true),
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
    bake,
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

it('applies the selected background and unstyled finish without replacing authored paint', () => {
  const f = fixture()
  f.studio.appearance.value = {
    ...defaultAppearance,
    material: 'Tinted glass',
    background: 'Charcoal',
  }
  f.studio.toggle(f.renderer)
  const scene = f.current()!
  const [glass, paint, floor] = scene.children as Mesh[]
  expect(scene.background).toEqual(backgrounds.Charcoal)
  expect(floor.material).toMatchObject({ color: backgrounds.Charcoal })
  expect(glass.material).toMatchObject({
    ...finishes['Tinted glass'],
    transparent: true,
    depthWrite: false,
  })
  expect(paint.material).toMatchObject({
    color: f.paint.color,
    opacity: 0.8,
    roughness: 0.45,
  })
  expect(f.metal).toMatchObject({
    opacity: 1,
    transparent: false,
    roughness: 1,
  })
  f.studio.dispose()
})

it('exports only the model with transparent pixels and restores the viewport clear color on failure', async () => {
  const f = fixture({} as GPUDevice)
  const view = f.renderer.getStudioView()!
  const clear = new Color('#132435')
  const setClearColor = vi.fn()
  Object.assign(view.renderer, {
    getClearColor: () => clear,
    getClearAlpha: () => 1,
    setClearColor,
  })
  f.renderer.getStudioView = () => view
  f.studio.appearance.value = {
    ...defaultAppearance,
    background: 'Transparent',
  }
  const trace = vi
    .spyOn(pathTrace, 'renderPathTraced')
    .mockResolvedValue(undefined)
  const read = vi
    .spyOn(StudioScene.prototype, 'readTransparent')
    .mockResolvedValue(f.canvas)
  f.studio.toggle(f.renderer)
  expect(f.current()!.background).toBeNull()
  expect(f.current()!.children).toHaveLength(view.faces.length)
  await expect(f.studio.capture(f.renderer)).resolves.toBe(f.blob)
  expect(trace.mock.calls[0][5].background).toBe('Transparent')
  expect(read).toHaveBeenCalledWith(view.renderer)
  expect(setClearColor.mock.calls).toEqual([
    [0, 0],
    [clear, 1],
  ])
  vi.spyOn(f.renderer, 'readFrame').mockImplementationOnce(() => {
    throw new Error('render failed')
  })
  await expect(f.studio.capture(f.renderer)).rejects.toThrow('render failed')
  expect(setClearColor).toHaveBeenCalledTimes(4)
  expect(setClearColor).toHaveBeenLastCalledWith(clear, 1)
  f.studio.dispose()
})

it('freezes custom dimensions and appearance for the trace and raster fallback', async () => {
  const f = fixture({} as GPUDevice)
  const trace = vi
    .spyOn(pathTrace, 'renderPathTraced')
    .mockResolvedValue(undefined)
  const size = { width: 1117, height: 590 }
  const appearance = {
    ...defaultAppearance,
    material: 'Brass',
    background: 'Slate blue',
  } as const
  f.studio.resolution.value = size
  f.studio.appearance.value = appearance
  const read = vi
    .spyOn(f.renderer, 'readFrame')
    .mockImplementation((encode, dimensions, frame) => {
      expect(dimensions).toEqual(size)
      expect(frame?.scene.background).toEqual(backgrounds['Slate blue'])
      return encode(f.canvas)
    })
  const capture = f.studio.capture(f.renderer)
  f.studio.resolution.value = undefined
  f.studio.appearance.value = defaultAppearance
  await expect(capture).resolves.toBe(f.blob)
  expect(trace.mock.calls[0][3]).toEqual(size)
  expect(trace.mock.calls[0][5]).toEqual(appearance)
  expect(read).toHaveBeenCalledOnce()
  f.studio.dispose()
})

it('checks resolution before requesting geometry or allocating GPU resources', async () => {
  const f = fixture()
  for (const width of [0, -1, NaN, 1.5, 8193]) {
    f.studio.resolution.value = { width, height: 720 }
    await expect(f.studio.capture(f.renderer)).rejects.toThrow('whole numbers')
  }
  expect(f.exportModel).not.toHaveBeenCalled()
  expect(resolutionError({ width: 8192, height: 8192 })).toContain('Reduce')
  expect(resolutionError({ width: 7680, height: 4320 })).toBeUndefined()
  expect(
    resolutionError({ width: 5000, height: 400 }, {
      limits: { maxTextureDimension2D: 4096 },
    } as GPUDevice)
  ).toContain('4096')
})

it.each(['mesh', 'parent', 'material', 'layer'])(
  'keeps a hidden %s out of the preview and both export paths',
  async (hidden) => {
    const f = fixture({} as GPUDevice)
    const [shown, part] = f.renderer.getStudioView()!.faces
    if (hidden === 'mesh') part.visible = false
    if (hidden === 'parent') new Group().add(part).visible = false
    if (hidden === 'material') f.paint.visible = false
    if (hidden === 'layer') part.layers.set(1)

    f.studio.toggle(f.renderer)
    // Only the visible mesh and the shadow floor should remain.
    expect(f.current()!.children).toHaveLength(2)
    const trace = vi
      .spyOn(pathTrace, 'renderPathTraced')
      .mockResolvedValue(undefined)
    const read = f.renderer.readFrame
    f.renderer.readFrame = (encode, size, frame) => {
      expect(frame?.scene.children).toHaveLength(2)
      return read(encode, size, frame)
    }
    await expect(f.studio.capture(f.renderer)).resolves.toBe(f.blob)
    expect(trace.mock.calls[0][1]).toEqual([shown])
    expect(f.exportModel).not.toHaveBeenCalled()
    shown.visible = false
    await expect(f.studio.capture(f.renderer)).rejects.toThrow(
      'No visible solids'
    )
    f.studio.dispose()
  }
)

it('waits for geometry after a workspace change and releases the preview on exit', () => {
  const { studio, renderer, current, dispose } = fixture()
  const view = renderer.getStudioView()
  const read = vi.spyOn(renderer, 'getStudioView').mockReturnValue(null)
  const ready = vi.fn()
  const unsubscribe = vi.fn(() => true)
  vi.mocked(renderer.subscribeFrames).mockReturnValue(unsubscribe)
  const leave = studio.watch(renderer, defaultAppearance, ready)
  expect(current()).toBeNull()
  const [frame] = vi.mocked(renderer.subscribeFrames).mock.calls[0]
  read.mockReturnValue(view)
  frame()
  const scene = current()
  expect(scene).not.toBeNull()
  frame()
  expect(current()).toBe(scene)
  expect(ready).toHaveBeenCalledExactlyOnceWith(true)
  leave()
  expect(unsubscribe).toHaveBeenCalledOnce()
  expect(dispose).toHaveBeenCalledOnce()
  expect(current()).toBeNull()
})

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
  const mapped = matchSolids(brep, faces)
  expect(mapped?.get(0)?.material).toBe(paint)
  expect(mapped?.get(1)?.material).toBe(metal)
  expect([...(mapped?.get(1)?.sources.keys() ?? [])]).toEqual([faces[0]])
  brep.faces[1].extras.KITTYCAD.uuid = 'missing'
  expect(matchSolids(brep, faces)).toBeUndefined()
  brep.faces[1].extras.KITTYCAD.uuid = '1'
  expect(matchSolids(brep, faces)).toBeUndefined()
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
    .spyOn(pathTrace, 'renderPathTraced')
    .mockResolvedValue(f.canvas)
  f.studio.toggle(f.renderer)
  const preview = f.current()
  expect(trace).not.toHaveBeenCalled()
  f.studio.appearance.value = { ...defaultAppearance, lighting: 'Side Light' }
  const capture = f.studio.capture(f.renderer)
  f.studio.appearance.value = { ...defaultAppearance, lighting: 'Soft Fill' }
  f.camera.position.x = 42
  await expect(capture).resolves.toBe(f.blob)
  expect(trace.mock.calls[0][5]).toEqual({
    ...defaultAppearance,
    lighting: 'Side Light',
  })
  expect(trace.mock.calls[0][2].position.x).toBe(0)
  expect(trace.mock.calls[0][3]).toEqual({ width: 3840, height: 5120 })
  expect(read).not.toHaveBeenCalled()
  expect(f.current()).toBe(preview)
  f.studio.dispose()
})

it.each([
  ['Soft Fill', 11],
  ['Softbox', 3],
] as const)(
  'keeps %s lighting when path tracing is turned off on WebGPU',
  async (lighting, panels) => {
    const f = fixture({} as GPUDevice)
    const trace = vi.spyOn(pathTrace, 'renderPathTraced')
    f.studio.appearance.value = { ...defaultAppearance, lighting }
    f.studio.pathTracing.value = false
    f.studio.toggle(f.renderer)
    const capture = f.studio.capture(f.renderer)
    f.studio.pathTracing.value = true
    f.studio.appearance.value = {
      ...defaultAppearance,
      lighting: 'Directional',
    }
    await expect(capture).resolves.toBe(f.blob)
    expect(trace).not.toHaveBeenCalled()
    const rooms = f.bake.mock.calls
    expect(rooms.map(([room]) => room.children.length)).toEqual([
      panels,
      panels,
    ])
    f.studio.dispose()
  }
)

it('uses raster export if unsupported but drops a cancelled trace without retrying', async () => {
  const f = fixture({} as GPUDevice)
  const read = vi.spyOn(f.renderer, 'readFrame')
  const trace = vi
    .spyOn(pathTrace, 'renderPathTraced')
    .mockResolvedValue(undefined)
  const progress = vi.fn()
  await expect(f.studio.capture(f.renderer, progress)).resolves.toBe(f.blob)
  expect(progress).toHaveBeenCalledWith('fallback')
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
