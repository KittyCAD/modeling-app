import { describe, expect, it, vi } from 'vitest'
import type { AssemblyGraph } from '@src/lib/kcl/assemblyMap/importGraph'
import {
  createImageLoader,
  verticalLayout,
  fitVertical,
  verticalRows,
  type VerticalResult,
} from '@src/lib/kcl/assemblyMap/vertical'

function example() {
  const edges = {
    root: ['one', 'two', 'params'],
    one: ['shared', 'root'],
    two: ['shared'],
    shared: [],
    params: [],
  }
  const graph: AssemblyGraph = {
    root: 'root',
    modules: new Map(
      Object.entries(edges).map(([path, imports]) => [
        path,
        { path, name: path, imports },
      ])
    ),
    buffers: new Set(),
    snapshot: { src: 'root', files: new Map() },
  }
  const index: VerticalResult['index'] = new Map([
    ['params', { sourceOnly: true }],
    ['two', { title: 'Assembly 2' }],
  ])
  return { graph, index }
}

describe('Vertical import tree', () => {
  it('starts with one open row and only hides explicit source-only entries', () => {
    const data = example()
    const rows = verticalRows(data, { all: false, zoom: 1 })
    expect(rows.map((r) => r.cards.map((c) => c.title))).toEqual([
      ['root'],
      ['one', 'Assembly 2'],
    ])
    expect(verticalRows(data, { all: true, zoom: 1 })[1].cards).toHaveLength(3)
    expect(
      verticalRows(data, { all: false, zoom: 1, branch: [] })
    ).toHaveLength(1)
  })
  it('follows just the selected branch, stops cycles, and keeps shared children accessible', () => {
    const data = example()
    const show = (branch: string[]) =>
      verticalRows(data, { all: false, zoom: 1, branch })
    const first = show(['root', 'one', 'root'])
    expect(first.map((r) => r.active)).toEqual([0, 0, -1])
    expect(first[2].cards[1]).toMatchObject({ cycle: true, imports: [] })
    expect(show(['root', 'two'])[2].cards.map((c) => c.path)).toEqual([
      'shared',
    ])
    expect(show(['root', 'removed'])).toHaveLength(2)
    data.graph.root = 'two'
    expect(verticalRows(data, { all: false, zoom: 1 })[1].cards[0].path).toBe(
      'shared'
    )
  })
})

describe('Vertical previews', () => {
  it('reuses saved images without rendering, and caches generated images per result', async () => {
    const data = example()
    const read = vi.fn(async () => new Uint8Array([42]))
    const render = vi.fn(async () => new Uint8Array([8]))
    data.index.set('one', { image: read })
    const load = createImageLoader({ ...data, render })
    const { signal } = new AbortController()
    const image = await load('one', signal)
    expect(image?.size).toBe(1)
    expect(await load('one', signal)).toBe(image)
    expect(await load('params', signal)).toBeUndefined()
    expect(read).toHaveBeenCalledOnce()
    expect(render).not.toHaveBeenCalled()
    const generated = await load('two', signal)
    expect(await load('two', signal)).toBe(generated)
    expect(render).toHaveBeenCalledExactlyOnceWith('two', signal, undefined)
    await load('two', signal, '@(lengthUnit = m)')
    expect(render).toHaveBeenCalledTimes(2)
  })
  it('skips cancelled offscreen renders without blocking subsequent requests', async () => {
    const render = vi.fn(async () => new Uint8Array([22]))
    const load = createImageLoader({ ...example(), render })
    const aborted = new AbortController()
    const pending = load('one', aborted.signal)
    aborted.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    expect((await load('two', new AbortController().signal))?.size).toBe(1)
    expect(render).toHaveBeenCalledOnce()
  })
})

it('fits a deep branch without clipping the root or squeezing labels into narrow images', () => {
  const zoom = fitVertical(8, 5, 1200, 560)
  const { step, gap, padding, rowHeight, width } = verticalLayout(zoom, 5, 1200)
  expect(rowHeight * 8 - gap + padding * 2).toBeCloseTo(560)
  expect(step).toBeGreaterThan(width)
  expect(step * 5 + padding * 2).toBeLessThanOrEqual(1200)
})
