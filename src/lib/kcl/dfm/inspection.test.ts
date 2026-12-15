import { expect, it, vi } from 'vitest'
import { signal } from '@preact/signals-core'
import { createInspection, selectedFaces } from '@src/lib/kcl/dfm/inspection'
import {
  parseResponse,
  type Inspection,
  type Response,
} from '@src/lib/kcl/dfm/protocol'
import type { Analyze } from '@src/lib/kcl/dfm/analysis'

const part: Inspection = {
  count: 2,
  index: 0,
  failures: [],
  faces: [0, 1, 2].map((id) => ({
    id,
    surface: id === 1 ? 'Planar' : 'Cylinder',
    error: null,
    mesh: { positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], indices: [0, 1, 2] },
  })),
  holes: [
    { id: 7, termination: 'blind', faces: [0, 1] },
    { id: 12, termination: 'through', faces: [2] },
  ],
}
it('highlights the selected wall and bottom without highlighting unrelated holes', () => {
  expect(selectedFaces(part, new Set([7]))).toEqual(new Set([0, 1]))
  expect(selectedFaces(part, new Set())).toEqual(new Set())
})
it('keeps the captured file stale until a fresh analysis succeeds', async () => {
  const revision = signal(1)
  const load = vi.fn(async () => Uint8Array.of(revision.value))
  const analyze: Analyze = async (bytes, index) => ({
    ok: true,
    result: { ...part, index, count: bytes[0] + 1 },
  })
  const view = createInspection(analyze, load, () => revision.value)
  await view.reload()
  revision.value++
  expect(view.stale.value).toBe(true)
  await view.body(1)
  await view.detect('blind')
  expect(view.result.value).toMatchObject({ index: 1, count: 2 })
  expect(view.stale.value).toBe(true)
  expect(load).toHaveBeenCalledTimes(1)
  await view.reload()
  expect(view.stale.value).toBe(false)
  expect(view.result.value?.count).toBe(3)
})
it('isolates views and discards completions after supersession or disposal', async () => {
  const requests: { signal: AbortSignal; finish: (reply: Response) => void }[] =
    []
  const analyze: Analyze = (_bytes, _index, _pattern, signal) =>
    new Promise((finish) => requests.push({ signal, finish }))
  const open = () =>
    createInspection(
      analyze,
      async () => Uint8Array.of(1),
      () => 0
    )
  const first = open()
  const second = open()
  const older = first.reload()
  const sibling = second.reload()
  await Promise.resolve()
  const newer = first.reload()
  await Promise.resolve()
  expect(requests.map((r) => r.signal.aborted)).toEqual([true, false, false])
  second.dispose()
  expect(requests[1].signal.aborted).toBe(true)
  requests[2].finish({ ok: true, result: part })
  await newer
  requests[0].finish({ ok: false, error: 'late error' })
  requests[1].finish({ ok: true, result: part })
  await Promise.all([older, sibling])
  expect(first.result.value).toEqual(part)
  expect(first.error.value).toBeUndefined()
  expect(second.result.value).toBeUndefined()
})
it('preserves dihedral failures and rejects dangling graph references and invalid mesh indices', () => {
  const parse = (result: Inspection) =>
    parseResponse({ version: 1, ok: true, result })
  const failed = {
    ...part,
    holes: [],
    failures: [{ faces: [0, 1] as const, reason: 'unclassified' }],
  }
  expect(parse(failed)).toMatchObject({
    _tag: 'Right',
    right: { result: failed },
  })
  expect(parse({ ...part, faces: part.faces.slice(0, 2) })._tag).toBe('Left')
  expect(
    parse({
      ...part,
      faces: part.faces.map((face) => ({
        ...face,
        mesh: { positions: [0, 0, 0], indices: [0, 1, 2] },
      })),
    })._tag
  ).toBe('Left')
})

it('auto-renders the latest revision, respects Analyze and stops on disable or close', async () => {
  vi.useFakeTimers()
  const enabled = signal(false)
  const revision = signal(1)
  const load = vi.fn(async () => Uint8Array.of(revision.value))
  const view = createInspection(
    async () => ({ ok: true, result: part }),
    load,
    () => revision.value,
    () => enabled.value
  )
  try {
    await vi.advanceTimersByTimeAsync(1000)
    expect(load).not.toHaveBeenCalled()
    enabled.value = true
    await vi.advanceTimersByTimeAsync(750)
    expect(load).toHaveBeenCalledTimes(1)
    revision.value++
    await vi.advanceTimersByTimeAsync(500)
    revision.value++
    await vi.advanceTimersByTimeAsync(500)
    expect(load).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(250)
    expect(load).toHaveBeenCalledTimes(2)
    expect(view.stale.value).toBe(false)
    revision.value++
    await view.reload()
    await vi.advanceTimersByTimeAsync(1000)
    expect(load).toHaveBeenCalledTimes(3)
    revision.value++
    enabled.value = false
    await vi.advanceTimersByTimeAsync(1000)
    expect(view.stale.value).toBe(true)
    enabled.value = true
    view.dispose()
    await vi.advanceTimersByTimeAsync(1000)
    expect(load).toHaveBeenCalledTimes(3)
  } finally {
    view.dispose()
    vi.useRealTimers()
  }
})
