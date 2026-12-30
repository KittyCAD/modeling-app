import { signal } from '@preact/signals-core'
import {
  openSavedKclScene,
  savedSceneSourceLocation,
  type SavedKclScene,
} from '@src/lib/kcl/modeling/savedScene'
import { afterEach, expect, onTestFinished, test, vi } from 'vitest'

vi.mock('@src/lib/fs-zds', async () => ({
  default: (await import('@chainner/node-path')).posix,
}))

function setup(canReuse = async () => true) {
  const glb = new ArrayBuffer(24)
  const header = new DataView(glb)
  header.setUint32(0, 0x46546c67, true)
  header.setUint32(4, 2, true)
  header.setUint32(8, glb.byteLength, true)
  const pair = Promise.withResolvers<{
    glb: ArrayBuffer
    graph: unknown
    filenames: Record<string, unknown>
  }>()
  const input = signal('saved')
  const stopChanges = vi.fn()
  const load = vi.fn((_version: string, _signal: AbortSignal) => pair.promise)
  const project = new AbortController()
  const opening = openSavedKclScene({
    cloud: {
      pathFor: () => '/project',
      savedSceneFor: () => ({ load, isCurrent: () => true }),
      subscribeProjectChanges: () => stopChanges,
    },
    projectId: 'project',
    source: '/project/main.kcl',
    projectSignal: project.signal,
    readInput: () => [input.value],
    getLibraryVersion: async () => '0.2.201',
    canReuse,
  })!
  onTestFinished(opening.dispose)
  return { glb, input, load, opening, pair, project, stopChanges }
}

afterEach(() => vi.restoreAllMocks())

test('publishes the pair and measures time when the renderer confirms the first frame', async () => {
  const { glb, load, opening, pair } = setup()
  const artifact = { type: 'plane', id: 'plane' }
  expect(opening.state.value.type).toBe('loading')
  pair.resolve({
    glb,
    graph: { map: { plane: artifact }, itemCount: 1 },
    filenames: {},
  })
  await vi.waitFor(() => expect(opening.state.value.type).toBe('saved'))
  expect(load).toHaveBeenCalledWith('0.2.201', expect.any(AbortSignal))
  expect(opening.state.value).toMatchObject({
    scene: { glb, artifacts: new Map([['plane', artifact]]) },
  })
  opening.firstFrame()
  expect(
    performance.getEntriesByName('Saved scene first frame')
  ).not.toHaveLength(0)
  opening.fallBack()
  expect(opening.state.value.type).toBe('live')
})

test('retains the displayed model after an edit until the live frame replaces it', async () => {
  const { glb, input, opening, pair } = setup()
  pair.resolve({ glb, graph: { map: {}, itemCount: 0 }, filenames: {} })
  await vi.waitFor(() => expect(opening.state.value.type).toBe('saved'))
  const before = opening.state.peek()
  opening.firstFrame()

  input.value = 'edited'
  await vi.waitFor(() => expect(opening.state.value.type).toBe('live'))
  expect(opening.isCurrent()).toBe(false)
  expect(opening.state.value).toEqual({
    type: 'live',
    previousScene: before.type === 'saved' ? before.scene : undefined,
  })
  opening.fallBack()
  expect(opening.state.value).toHaveProperty('previousScene.glb', glb)
  opening.releasePreview()
  expect(opening.state.value).toEqual({ type: 'live' })
})

test.each(['edit', 'close'] as const)(
  'discards a pair that arrives after project %s',
  async (reason) => {
    const { glb, input, load, opening, pair, project, stopChanges } = setup()
    await vi.waitFor(() => expect(load).toHaveBeenCalledOnce())
    if (reason === 'edit') input.value = 'edited'
    else project.abort()
    await Promise.resolve()
    expect(load.mock.calls[0][1].aborted).toBe(true)
    pair.resolve({ glb, graph: { map: {}, itemCount: 0 }, filenames: {} })
    await Promise.resolve()
    expect(opening.state.value.type).toBe('live')
    expect(stopChanges).toHaveBeenCalledOnce()
  }
)

test('falls back if only unusable model bytes arrive', async () => {
  const { opening, pair } = setup()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  pair.resolve({
    glb: new ArrayBuffer(4),
    graph: { map: {}, itemCount: 0 },
    filenames: {},
  })
  await vi.waitFor(() => expect(opening.state.value.type).toBe('live'))
})

test('keeps the live path when an open buffer differs from saved source', async () => {
  const { opening, load } = setup(async () => false)
  await vi.waitFor(() => expect(opening.state.value.type).toBe('live'))
  expect(load).not.toHaveBeenCalled()
})

test('resolves the originating module of a saved edge within the project', () => {
  const scene: SavedKclScene = {
    glb: new ArrayBuffer(0),
    artifacts: new Map(),
    filenames: {
      0: { type: 'Main' },
      1: { type: 'Local', value: 'parts/arm.kcl' },
      2: { type: 'Local', value: '../other-project/main.kcl' },
      3: { type: 'Std', value: 'std' },
    },
  }
  for (const [id, module] of [
    ['main', 0],
    ['import', 1],
    ['outside', 2],
    ['std', 3],
  ] as const) {
    scene.artifacts.set(id, {
      type: 'segment',
      id,
      pathId: 'sketch',
      surfaceId: null,
      edgeIds: [],
      commonSurfaceIds: [],
      codeRef: {
        range: [8, 14, module],
        nodePath: { steps: [] },
        pathToNode: [],
      },
    })
  }
  expect(
    savedSceneSourceLocation(scene, 'main', '/project', '/project/main.kcl')
  ).toEqual({ path: '/project/main.kcl', range: [8, 14, 0] })
  expect(
    savedSceneSourceLocation(scene, 'import', '/project', '/project/main.kcl')
  ).toEqual({ path: '/project/parts/arm.kcl', range: [8, 14, 1] })
  expect(
    savedSceneSourceLocation(scene, 'outside', '/project', '/project/main.kcl')
  ).toBeUndefined()
  expect(
    savedSceneSourceLocation(scene, 'std', '/project', '/project/main.kcl')
  ).toBeUndefined()
})
