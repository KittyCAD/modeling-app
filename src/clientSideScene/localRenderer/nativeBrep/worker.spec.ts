// Vite needs the generated tessellator package even though its exports are mocked.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  initialize: vi.fn(),
  readRhinoPreview: vi.fn(),
  tessellate: vi.fn(),
  newTessellator: vi.fn(),
}))
vi.mock(
  '@src/clientSideScene/localRenderer/nativeBrep/readRhinoPreview',
  () => ({
    readRhinoPreview: mocks.readRhinoPreview,
  })
)
vi.mock('@rust/display-tessellation/pkg/display_tessellation.js', () => ({
  default: mocks.initialize,
  PreviewTessellator: class {
    constructor(...args: unknown[]) {
      mocks.newTessellator(...args)
    }
    tessellate = mocks.tessellate
    free() {}
  },
}))
vi.mock(
  '@rust/display-tessellation/pkg/display_tessellation_bg.wasm?url',
  () => ({
    default: 'display.wasm',
  })
)

describe('native B-rep worker', () => {
  let scope: {
    onmessage: ((event: MessageEvent) => void) | null
    postMessage: ReturnType<typeof vi.fn>
  }
  let free: ReturnType<typeof vi.fn>
  const brep = { surfaces: [], faces: [], loops: [], curves2D: [] }

  beforeEach(async () => {
    vi.resetModules()
    mocks.initialize.mockResolvedValue(undefined)
    mocks.readRhinoPreview.mockReset()
    mocks.tessellate.mockReset()
    mocks.newTessellator.mockClear()
    free = vi.fn()
    mocks.tessellate.mockImplementation(() => ({
      positions: () => new Float32Array([1, 2, 3]),
      normals: () => new Float32Array([0, 1, 0]),
      face_count: () => 0,
      free,
    }))
    scope = { onmessage: null, postMessage: vi.fn() }
    vi.stubGlobal('self', scope)
    await import('@src/clientSideScene/localRenderer/nativeBrep/worker')
  })
  afterEach(() => vi.unstubAllGlobals())

  it('accepts an empty current-version scene', async () => {
    scope.onmessage?.({
      data: {
        id: 1,
        snapshot: JSON.stringify({
          version: 1,
          coordinateSystem: 'z-up',
          bodies: [],
        }),
        refinement: 0,
      },
    } as MessageEvent)
    await vi.waitFor(() => expect(scope.postMessage).toHaveBeenCalled())
    expect(scope.postMessage.mock.calls[0][0]).toMatchObject({
      id: 1,
      faceCount: 0,
    })
    expect(scope.postMessage.mock.calls[0][0].positions).toHaveLength(0)
    expect(mocks.tessellate).not.toHaveBeenCalled()
  })

  it('preserves the legacy single-body snapshot frame', async () => {
    scope.onmessage?.({
      data: {
        id: 1,
        snapshot: JSON.stringify({ version: 1, brep }),
        refinement: 0,
      },
    } as MessageEvent)
    await vi.waitFor(() => expect(scope.postMessage).toHaveBeenCalled())
    expect(Array.from(scope.postMessage.mock.calls[0][0].positions)).toEqual([
      1, 2, 3,
    ])
    expect(free).toHaveBeenCalledTimes(1)
  })

  it('frees an allocated mesh when reading it fails and handles the next request', async () => {
    const failedFree = vi.fn()
    mocks.tessellate.mockReturnValueOnce({
      positions: () => {
        throw new Error('Cannot read positions')
      },
      free: failedFree,
    })
    const snapshot = JSON.stringify({ version: 1, brep })
    scope.onmessage?.({
      data: { id: 1, snapshot, refinement: 0 },
    } as MessageEvent)
    await vi.waitFor(() => expect(scope.postMessage).toHaveBeenCalledOnce())
    expect(scope.postMessage.mock.calls[0][0]).toEqual({
      id: 1,
      error: 'Cannot read positions',
    })
    expect(failedFree).toHaveBeenCalledTimes(1)

    scope.onmessage?.({
      data: { id: 2, snapshot, refinement: 0 },
    } as MessageEvent)
    await vi.waitFor(() => expect(scope.postMessage).toHaveBeenCalledTimes(2))
    expect(scope.postMessage.mock.calls[1][0]).toMatchObject({ id: 2 })
    expect(Array.from(scope.postMessage.mock.calls[1][0].positions)).toEqual([
      1, 2, 3,
    ])
    expect(free).toHaveBeenCalledTimes(1)
    expect(failedFree).toHaveBeenCalledTimes(1)
  })

  it('returns the remaining mesh when tessellating one body fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      mocks.tessellate.mockImplementationOnce(() => {
        throw new Error('Invalid NURBS dimensions')
      })
      scope.onmessage?.({
        data: {
          id: 1,
          snapshot: JSON.stringify({
            version: 1,
            coordinateSystem: 'z-up',
            bodies: [
              { id: 'unsupported', brep },
              { id: 'valid', brep: { ...brep, loops: [{}] } },
            ],
          }),
          refinement: 0,
        },
      } as MessageEvent)
      await vi.waitFor(() => expect(scope.postMessage).toHaveBeenCalledOnce())
      expect(scope.postMessage.mock.calls[0][0]).toMatchObject({
        id: 1,
        positions: new Float32Array([1, 3, -2]),
      })
      expect(warn).toHaveBeenCalledWith(
        '[Native B-rep preview] Skipped bodies',
        expect.stringContaining('unsupported: Invalid NURBS dimensions')
      )
    } finally {
      warn.mockRestore()
    }
  })

  it('remeshes unchanged geometry after the scene shrinks', async () => {
    const bodies = [
      { id: 'one', brep },
      { id: 'two', brep: { ...brep, loops: [{}] } },
    ]
    for (const id of [1, 2]) {
      scope.onmessage?.({
        data: {
          id,
          snapshot: JSON.stringify({
            version: 1,
            coordinateSystem: 'z-up',
            bodies: id === 1 ? bodies : bodies.slice(0, 1),
          }),
          refinement: 0,
        },
      } as MessageEvent)
      await vi.waitFor(() =>
        expect(scope.postMessage).toHaveBeenCalledTimes(id)
      )
    }

    const calls = mocks.tessellate.mock.calls
    expect(calls).toHaveLength(3)
    expect(calls[2][0]).toBe(calls[0][0])
    expect(
      mocks.newTessellator.mock.calls.map(([, bodyCount]) => bodyCount)
    ).toEqual([2, 1])
    expect(free).toHaveBeenCalledTimes(3)
  })

  it('reuses unchanged geometry, remeshes changes under the same body ID, and keeps cached buffers untransformed', async () => {
    const send = async (id: number, changed: boolean, refinement = 0) => {
      scope.onmessage?.({
        data: {
          id,
          refinement,
          snapshot: JSON.stringify({
            version: 1,
            coordinateSystem: 'z-up',
            bodies: [
              { id: 'one', brep },
              { id: 'two', brep: { ...brep, loops: changed ? [{}] : [] } },
            ],
          }),
        },
      } as MessageEvent)
      await vi.waitFor(() =>
        expect(scope.postMessage).toHaveBeenCalledTimes(id)
      )
    }
    await send(1, false)
    expect(mocks.tessellate).toHaveBeenCalledTimes(1)
    await send(2, true)
    expect(mocks.tessellate).toHaveBeenCalledTimes(2)
    for (const [response, options] of scope.postMessage.mock.calls) {
      expect(Array.from(response.positions)).toEqual([1, 3, -2, 1, 3, -2])
      expect(Array.from(response.normals)).toEqual([0, 0, -1, 0, 0, -1])
      expect(options.transfer).toEqual([
        response.positions.buffer,
        response.normals.buffer,
      ])
    }
    await send(3, true, 1)
    expect(mocks.tessellate).toHaveBeenCalledTimes(4)
    expect(free).toHaveBeenCalledTimes(4)
    scope.onmessage?.({
      data: {
        id: 4,
        snapshot: JSON.stringify({
          version: 1,
          coordinateSystem: 'z-up',
          bodies: [],
        }),
        refinement: 1,
      },
    } as MessageEvent)
    await vi.waitFor(() => expect(scope.postMessage).toHaveBeenCalledTimes(4))
    await send(5, true, 1)
    expect(mocks.tessellate).toHaveBeenCalledTimes(6)
  })

  it('reuses the binary preview and keeps body meshes for a different archive of the same geometry', async () => {
    mocks.readRhinoPreview.mockResolvedValue(
      JSON.stringify({
        version: 1,
        coordinateSystem: 'z-up',
        bodies: [{ id: 'body', brep }],
      })
    )
    mocks.tessellate.mockReturnValue({
      positions: () => new Float32Array(1_000_008),
      normals: () => new Float32Array(1_000_008),
      face_count: () => 1,
      free,
    })
    const send = async (id: number, snapshot: Uint8Array) => {
      scope.onmessage?.({
        data: { id, snapshot, refinement: 0 },
      } as MessageEvent)
      await vi.waitFor(() =>
        expect(scope.postMessage).toHaveBeenLastCalledWith(
          expect.objectContaining({ id, faceCount: 1 })
        )
      )
    }
    const archive = new Uint8Array(18 * 1024 * 1024)
    const changedArchive = archive.slice()
    changedArchive[changedArchive.length - 1] = 1

    await send(1, archive)
    await send(2, archive.slice())
    expect(mocks.readRhinoPreview).toHaveBeenCalledTimes(1)
    expect(mocks.tessellate).toHaveBeenCalledTimes(1)

    await send(3, changedArchive)
    expect(mocks.readRhinoPreview).toHaveBeenCalledTimes(2)
    expect(mocks.tessellate).toHaveBeenCalledTimes(1)
  })

  it('remeshes a repeated body when its cached triangles exceed the remaining budget', async () => {
    mocks.tessellate.mockImplementation(
      (_snapshot: string, remaining: number) => {
        const triangles = Math.min(110_000, remaining)
        return {
          positions: () => new Float32Array(triangles * 9),
          normals: () => new Float32Array(triangles * 9),
          face_count: () => 1,
          free,
        }
      }
    )
    scope.onmessage?.({
      data: {
        id: 1,
        refinement: 0,
        snapshot: JSON.stringify({
          version: 1,
          coordinateSystem: 'z-up',
          bodies: [
            { id: 'first', brep },
            { id: 'copy', brep },
          ],
        }),
      },
    } as MessageEvent)
    await vi.waitFor(() => expect(scope.postMessage).toHaveBeenCalledOnce())
    const [result] = scope.postMessage.mock.calls[0]
    expect(result.faceCount).toBe(2)
    expect(result.positions).toHaveLength(200_000 * 9)
  })

  it('returns a partial scene and stops tessellating when the triangle budget is full', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const makeMesh = (triangles: number) => ({
      positions: () => new Float32Array(triangles * 9),
      normals: () => new Float32Array(triangles * 9),
      face_count: () => 1,
      free,
    })
    try {
      mocks.tessellate
        .mockReturnValueOnce(makeMesh(110_000))
        .mockReturnValueOnce(makeMesh(110_000))
        .mockReturnValueOnce(makeMesh(90_000))
      scope.onmessage?.({
        data: {
          id: 1,
          refinement: 0,
          snapshot: JSON.stringify({
            version: 1,
            coordinateSystem: 'z-up',
            bodies: [
              { id: 'one', brep },
              { id: 'two', brep: { ...brep, loops: [{}] } },
              { id: 'three', brep: { ...brep, loops: [{}, {}] } },
              { id: 'four', brep: { ...brep, loops: [{}, {}, {}] } },
            ],
          }),
        },
      } as MessageEvent)
      await vi.waitFor(() => expect(scope.postMessage).toHaveBeenCalledOnce())
      const response = scope.postMessage.mock.calls[0][0]
      expect(response.positions).toHaveLength(200_000 * 9)
      expect(response).toMatchObject({
        faceCount: 2,
        omittedBodies: [
          'two: Scene preview triangle budget exceeded',
          'four: Scene preview triangle budget exceeded',
        ],
      })
      expect(mocks.tessellate).toHaveBeenCalledTimes(3)
      expect(free).toHaveBeenCalledTimes(3)
    } finally {
      warn.mockRestore()
    }
  })

  it.each([
    {
      version: 1,
      coordinateSystem: 'z-up',
      bodies: [],
      errors: ['Invalid trim'],
    },
    { version: 2, coordinateSystem: 'z-up', bodies: [] },
    { version: 1, coordinateSystem: 'y-up', bodies: [{ id: 'one', brep }] },
    { version: 1, bodies: [{ id: 'one', brep }] },
  ])('reports unreadable scenes and recovers', async (scene) => {
    scope.onmessage?.({
      data: { id: 1, snapshot: JSON.stringify(scene), refinement: 0 },
    } as MessageEvent)
    await vi.waitFor(() => expect(scope.postMessage).toHaveBeenCalled())
    expect(scope.postMessage.mock.calls[0][0]).toMatchObject({
      id: 1,
      error: expect.any(String),
    })
    expect(mocks.tessellate).not.toHaveBeenCalled()

    scope.onmessage?.({
      data: {
        id: 2,
        snapshot: JSON.stringify({
          version: 1,
          coordinateSystem: 'z-up',
          bodies: [{ id: 'one', brep }],
        }),
        refinement: 0,
      },
    } as MessageEvent)
    await vi.waitFor(() => expect(scope.postMessage).toHaveBeenCalledTimes(2))
    expect(Array.from(scope.postMessage.mock.calls[1][0].positions)).toEqual([
      1, 3, -2,
    ])
    expect(Array.from(scope.postMessage.mock.calls[1][0].normals)).toEqual([
      0, 0, -1,
    ])
  })
})
