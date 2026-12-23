import { isArray } from '@src/lib/utils'
import {
  BufferGeometry,
  Color,
  InterleavedBuffer,
  InterleavedBufferAttribute,
  Mesh,
  PerspectiveCamera,
  Scene,
  type Vector2,
} from 'three'
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js'
import { LineSegments2 } from 'three/examples/jsm/lines/webgpu/LineSegments2.js'
import {
  Line2NodeMaterial,
  MeshStandardNodeMaterial,
  type WebGPURenderer,
} from 'three/webgpu'
import { describe, expect, it, vi } from 'vitest'
import { createPlaneMaterials } from '@src/clientSideScene/localRenderer/planeMaterials'
import { IntegerIdPicker } from '@src/clientSideScene/localRenderer/IntegerIdPicker'
import { buildDrawnFaces } from '@src/clientSideScene/localRenderer/faceBatches'
import { fieldMesh } from '@src/clientSideScene/localRenderer/implicit/field'
import {
  EdgeTargetType,
  selectionTypeTag,
} from '@src/clientSideScene/localRenderer/selectionId'

describe('IntegerIdPicker', () => {
  it.each(['field', 'surface'])(
    'only returns %s owners agreed by both depth passes and the current revision',
    async (mode) => {
      const body = fieldMesh({
        version: 1,
        revision: 0,
        body: 'body',
        bounds: [
          [-2, -2, 0],
          [2, 2, 4],
        ],
        nodes: [
          {
            op: 'base',
            origin: [0, 0, 0],
            x: [1, 0, 0],
            y: [0, 1, 0],
            normal: [0, 0, 1],
            length: 4,
            curves: [['circle', [0, 0], 2]],
          },
        ],
      })
      if (mode === 'surface') {
        body.material.dispose()
        body.material = new MeshStandardNodeMaterial()
        body.userData.implicitSurfaceMesh = true
      }
      const occluder = body.clone()
      const orders: number[][] = []
      const read = vi.fn<WebGPURenderer['readRenderTargetPixelsAsync']>()
      const renderer = {
        getDrawingBufferSize: (size: Vector2) => size.set(10, 10),
        getRenderTarget: () => null,
        setRenderTarget: vi.fn(),
        render: (scene: Scene) =>
          orders.push(scene.children.map((child) => child.renderOrder)),
        readRenderTargetPixelsAsync: read,
      } as unknown as WebGPURenderer
      const picker = new IntegerIdPicker(renderer)
      picker.setFieldBodies([body, occluder], (target) => target === body)
      const input = {
        x: 5,
        y: 5,
        streamWidth: 10,
        streamHeight: 10,
        camera: new PerspectiveCamera(),
      }
      read
        .mockResolvedValueOnce(new Uint32Array([1]))
        .mockResolvedValueOnce(new Uint32Array([1]))
      expect(await picker.pick(input)).toEqual({
        target: body,
        stale: false,
        fieldPixelNdc: [expect.closeTo(0.1), expect.closeTo(-0.1)],
      })
      expect(orders).toEqual([
        [1, 2],
        [-1, -2],
      ])
      read.mockResolvedValueOnce(new Uint32Array([2]))
      expect(await picker.pick(input)).toEqual({ target: null, stale: false })
      read
        .mockResolvedValueOnce(new Uint32Array([1]))
        .mockResolvedValueOnce(new Uint32Array([2]))
      expect(await picker.pick(input)).toEqual({ target: null, stale: false })
      const pending = Promise.withResolvers<Uint32Array>()
      read.mockReturnValueOnce(pending.promise)
      const stale = picker.pick(input)
      picker.clearModel()
      pending.resolve(new Uint32Array([1]))
      expect(await stale).toEqual({ target: null, stale: true })
      picker.dispose()
      body.geometry.dispose()
      body.material.dispose()
    }
  )

  it('preserves visible body priority for targets and filtered occluders', async () => {
    const front = new Mesh(undefined, new MeshStandardNodeMaterial())
    const back = new Mesh(undefined, new MeshStandardNodeMaterial())
    back.material.polygonOffset = true
    back.material.polygonOffsetUnits = 4
    back.material.polygonOffsetFactor = 1 / 256
    const model = new Scene()
    model.add(front, back)
    const render = vi.fn()
    const renderer = {
      getDrawingBufferSize: (size: Vector2) => size.set(10, 10),
      getRenderTarget: () => null,
      setRenderTarget: vi.fn(),
      render,
      readRenderTargetPixelsAsync: async () => new Uint32Array([1]),
    } as unknown as WebGPURenderer
    const picker = new IntegerIdPicker(renderer)
    picker.setTargets([front], model)
    await picker.pick({
      x: 5,
      y: 5,
      streamWidth: 10,
      streamHeight: 10,
      camera: new PerspectiveCamera(),
    })
    const scene: Scene = render.mock.calls[0][0]
    const proxies = scene.children.filter(
      (object): object is Mesh => object instanceof Mesh
    )
    expect(
      proxies.map(
        (proxy) =>
          (isArray(proxy.material) ? proxy.material[0] : proxy.material)
            .polygonOffsetUnits
      )
    ).toEqual([4, 0])
    expect(
      proxies.map(
        (proxy) =>
          (isArray(proxy.material) ? proxy.material[0] : proxy.material)
            .polygonOffsetFactor
      )
    ).toEqual([1 / 256, 0])
    picker.dispose()
  })

  it.each([false, true])(
    'keeps sketch picking ahead of visible reference planes (filtered: %s)',
    async (filtered) => {
      const plane = new Mesh(
        undefined,
        createPlaneMaterials(new Color(1, 0, 0), 0.1).fillMaterial
      )
      const region = new Mesh(undefined, new MeshStandardNodeMaterial())
      region.userData.isSketchRegion = true
      const geometry = new LineSegmentsGeometry()
      geometry.setPositions([0, 0, 0, 1, 0, 0])
      const lines = new LineSegments2(geometry, new Line2NodeMaterial())
      const render = vi.fn()
      const renderer = {
        domElement: {
          getBoundingClientRect: () => ({ width: 10, height: 10 }),
        },
        getDrawingBufferSize: (size: Vector2) => size.set(10, 10),
        getRenderTarget: () => null,
        setRenderTarget: vi.fn(),
        render,
        readRenderTargetPixelsAsync: async () => new Uint32Array([1]),
      } as unknown as WebGPURenderer
      const picker = new IntegerIdPicker(renderer)
      picker.setTargets(
        filtered ? [region] : [plane, region],
        plane,
        undefined,
        {
          source: lines,
          targets: [
            { object: lines, ranges: [{ firstSegment: 0, segmentCount: 1 }] },
          ],
        }
      )
      await picker.pick({
        x: 5,
        y: 5,
        streamWidth: 10,
        streamHeight: 10,
        camera: new PerspectiveCamera(),
      })
      const scene: Scene = render.mock.calls[0][0]
      const proxies = scene.children.filter(
        (object): object is Mesh => object instanceof Mesh
      )
      const materials = proxies.map((proxy) =>
        isArray(proxy.material) ? proxy.material[0] : proxy.material
      )
      expect(materials).toHaveLength(3)
      const [planeMaterial, regionMaterial, lineMaterial] = materials
      for (const property of [
        'polygonOffsetFactor',
        'polygonOffsetUnits',
      ] as const) {
        expect(regionMaterial[property]).toBeLessThan(planeMaterial[property])
        expect(lineMaterial[property]).toBeLessThan(regionMaterial[property])
      }
      picker.dispose()
      geometry.dispose()
      lines.material.dispose()
      plane.material.dispose()
      region.material.dispose()
    }
  )

  it('reads one cursor pixel from the active ID buffer and resolves its target', async () => {
    // Supply the GPU output: this exercises readback and ID decoding, not the growth shader.
    let grownId = 2 | selectionTypeTag(EdgeTargetType.BodyEdge)
    const sketchId = 3 | selectionTypeTag(EdgeTargetType.SketchLine)
    const readRenderTargetPixelsAsync = vi.fn(
      async (
        target: { texture: { name: string } },
        x: number,
        y: number,
        width: number,
        height: number
      ) => {
        expect([x, y, width, height]).toEqual([9, 17, 1, 1])
        return Uint32Array.of(
          target.texture.name === 'local-renderer-grown-selection-ids'
            ? grownId
            : 1
        )
      }
    )
    const render = vi.fn()
    const renderer = {
      backend: {},
      autoClear: true,
      domElement: { getBoundingClientRect: () => ({ width: 32, height: 32 }) },
      getDrawingBufferSize: (size: Vector2) => size.set(32, 32),
      getRenderTarget: () => null,
      setRenderTarget: vi.fn(),
      render,
      readRenderTargetPixelsAsync,
    } as unknown as WebGPURenderer
    const face = new Mesh()
    const geometry = new LineSegmentsGeometry().setPositions([0, 0, 0, 1, 0, 0])
    const material = new Line2NodeMaterial()
    const edge = new LineSegments2(geometry, material)
    const sketchLine = new LineSegments2(geometry, material)
    const picker = new IntegerIdPicker(renderer)
    picker.setTargets(
      [face],
      null,
      { source: edge, targets: [{ object: edge, ranges: [] }] },
      { source: sketchLine, targets: [{ object: sketchLine, ranges: [] }] }
    )
    const camera = new PerspectiveCamera()
    const cursor = { x: 9, y: 17, streamWidth: 32, streamHeight: 32, camera }

    expect((await picker.pick(cursor))?.target).toBe(edge)
    grownId = sketchId
    edge.visible = false
    picker.invalidate()
    expect((await picker.pick(cursor))?.target).toBe(sketchLine)
    render.mockClear()
    sketchLine.visible = false
    picker.invalidate()
    expect((await picker.pick(cursor))?.target).toBe(face)
    expect(render).toHaveBeenCalledTimes(1)
    expect(readRenderTargetPixelsAsync).toHaveBeenCalledTimes(3)

    picker.dispose()
    geometry.dispose()
    material.dispose()
  })

  it('accepts an edge source before its geometry has been populated', () => {
    const geometry = new LineSegmentsGeometry()
    const material = new Line2NodeMaterial()
    const source = new LineSegments2(geometry, material)
    const picker = new IntegerIdPicker({} as WebGPURenderer)

    // Three defaults instanceCount to Infinity until setPositions is called.
    expect(geometry.instanceCount).toBe(Infinity)
    expect(() =>
      picker.setTargets([], null, { source, targets: [] })
    ).not.toThrow()

    picker.dispose()
    geometry.dispose()
    material.dispose()
  })

  it('picks batched faces by their face index', async () => {
    const material = new MeshStandardNodeMaterial()
    material.polygonOffset = true
    material.polygonOffsetFactor = 1 / 256
    material.polygonOffsetUnits = 16
    // Stored as the engine exports faces: positions and normals interleaved.
    const triangle = () => {
      const buffer = new InterleavedBuffer(
        new Float32Array([
          0, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 1,
        ]),
        6
      )
      const geometry = new BufferGeometry()
      geometry.setAttribute(
        'position',
        new InterleavedBufferAttribute(buffer, 3, 0)
      )
      geometry.setAttribute(
        'normal',
        new InterleavedBufferAttribute(buffer, 3, 3)
      )
      return geometry
    }
    const faces = [0, 1, 2].map(() => new Mesh(triangle(), material))
    const drawn = buildDrawnFaces(faces)
    let pixel = 0
    const render = vi.fn()
    const renderer = {
      getDrawingBufferSize: (size: Vector2) => size.set(10, 10),
      getRenderTarget: () => null,
      setRenderTarget: vi.fn(),
      render,
      readRenderTargetPixelsAsync: async () => new Uint32Array([pixel]),
    } as unknown as WebGPURenderer
    const picker = new IntegerIdPicker(renderer)
    picker.setTargets([], null, undefined, undefined, {
      drawn,
      isTarget: (face) => face !== faces[1],
    })
    const pickId = async (id: number) => {
      pixel = id
      const result = await picker.pick({
        x: 5,
        y: 5,
        streamWidth: 10,
        streamHeight: 10,
        camera: new PerspectiveCamera(),
      })
      return result?.target
    }

    // ID 0 is the background, so the faces start at 1.
    expect(await pickId(1)).toBe(faces[0])
    // Not a target, but it still blocks picks behind it.
    expect(await pickId(2)).toBeNull()
    expect(await pickId(3)).toBe(faces[2])
    // One proxy draws the whole batch, with the batch's depth bias.
    const scene: Scene = render.mock.calls[0][0]
    expect(scene.children).toHaveLength(1)
    const [proxy] = scene.children
    if (!(proxy instanceof Mesh)) {
      throw new Error('Missing batch proxy')
    }
    expect(proxy.geometry).toBe(drawn.batches[0].geometry)
    const proxyMaterial = isArray(proxy.material)
      ? proxy.material[0]
      : proxy.material
    expect(proxyMaterial.polygonOffsetUnits).toBe(16)
    expect(proxyMaterial.polygonOffsetFactor).toBe(1 / 256)

    // A visible body omitted from a partial GLB writes depth but consumes no face ID.
    const omitted = new Mesh(triangle(), material)
    picker.setTargets([], null, undefined, undefined, {
      drawn,
      blockers: [omitted],
      isTarget: () => true,
    })
    expect(await pickId(0)).toBeNull()
    expect(await pickId(1)).toBe(faces[0])
    expect(scene.children).toHaveLength(2)
    expect(scene.children[0]).toMatchObject({ userData: { pickId: 0 } })
    expect((scene.children[0] as Mesh).geometry).toBe(omitted.geometry)
    picker.dispose()
    omitted.geometry.dispose()
  })
})
