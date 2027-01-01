import { bounds } from '@src/lib/printing/geometry'
import { runSlice } from '@src/lib/printing/runSlice'
import {
  arrange,
  defaultSettings,
  type SliceInput,
} from '@src/lib/printing/slicing'
import { afterEach, describe, expect, it, vi } from 'vitest'

function input(): SliceInput {
  const stl = new Uint8Array(134)
  const data = new DataView(stl.buffer)
  data.setUint32(80, 1, true)
  const floats = [0, 0, 1, 200, -90, 80, 210, -90, 80, 200, -60, 84]
  floats.forEach((v, i) => data.setFloat32(84 + 4 * i, v, true))
  return { stl, settings: defaultSettings('x1c') }
}

describe('Studio plate preparation', () => {
  it('centers offset world coordinates and drops the mesh to the plate without scaling it', () => {
    const model = input()
    const copy = new Uint8Array(model.stl)
    const view = new DataView(copy.buffer)
    expect(bounds(copy, true)).toEqual([10, 30, 4])
    expect(bounds(model.stl)).toEqual([10, 30, 4])
    expect(view.getFloat32(92, true)).toBe(1)
    expect(view.getFloat32(96, true)).toBe(-5)
    expect(view.getFloat32(100, true)).toBe(-15)
    expect(view.getFloat32(104, true)).toBe(0)
    expect(new DataView(model.stl.buffer).getFloat32(104, true)).toBe(80)
  })
  it('centers copies with clearance on a single Bambu plate and rejects overflow', () => {
    const settings = { ...defaultSettings('p1s'), copies: 3 }
    const positions = arrange([38, 38, 16.4], settings)
    expect(positions).toHaveLength(3)
    if (positions instanceof Error) return
    for (const [i, a] of positions.entries()) {
      for (const b of positions.slice(i + 1)) {
        expect(
          Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y))
        ).toBeGreaterThanOrEqual(48)
      }
    }
    expect(arrange([162, 151, 10], settings)).toBeInstanceOf(Error)
    expect(arrange([221, 236, 10], { ...settings, copies: 1 })).toHaveLength(1)
    expect(arrange([238, 236, 10], { ...settings, copies: 1 })).toBeInstanceOf(
      Error
    )
    expect(arrange([10, 10, 257], settings)).toBeInstanceOf(Error)
    expect(arrange([10, 10, 0.1], settings)).toBeInstanceOf(Error)
  })
  it('allows a wide part when the cutter corner can remain clear', () => {
    const result = arrange([245, 215, 23], defaultSettings('x1c'))
    expect(result).toHaveLength(1)
    if (!(result instanceof Error))
      expect(result[0].y - 215 / 2).toBeGreaterThan(28)
  })
})

describe('slicing worker lifecycle', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })
  it('keeps the worker alive until the real result follows native progress', async () => {
    const terminate = vi.fn()
    let deliver: (data: unknown) => void = () => {}
    vi.stubGlobal(
      'Worker',
      class {
        terminate = terminate
        onmessage?: (event: { data: unknown }) => void
        postMessage() {
          deliver = (data) => this.onmessage?.({ data })
        }
      }
    )
    const progress = vi.fn()
    const promise = runSlice(input(), new AbortController().signal, progress)
    deliver({
      type: 'SLICE_PROGRESS',
      percent: 25,
      stage: 'Generating infill regions',
    })
    deliver({ type: 'SLICE_PROGRESS', percent: 100, stage: 'Finished project' })
    expect(progress).toHaveBeenCalledWith('25% · Generating infill regions')
    expect(terminate).not.toHaveBeenCalled()
    const output = { gcode: new Uint8Array([1, 2, 3]) }
    deliver({ type: 'done', output })
    await expect(promise).resolves.toBe(output)
    expect(terminate).toHaveBeenCalledOnce()
  })
  it('terminates native work on cancellation and retains the source bytes', async () => {
    const terminate = vi.fn()
    const postMessage = vi.fn()
    vi.stubGlobal(
      'Worker',
      class {
        terminate = terminate
        postMessage = postMessage
      }
    )
    const job = input()
    const second = input()
    job.additional = [{ stl: second.stl, label: 'washer' }]
    const controller = new AbortController()
    const promise = runSlice(job, controller.signal, vi.fn())
    const [payload, transfers] = postMessage.mock.calls[0]
    expect(payload.stl.buffer).not.toBe(job.stl.buffer)
    expect(payload.additional[0].stl.buffer).not.toBe(second.stl.buffer)
    expect(payload.additional[0].label).toBe('washer')
    expect(transfers).toEqual([
      payload.stl.buffer,
      payload.additional[0].stl.buffer,
    ])
    controller.abort()
    await expect(promise).rejects.toMatchObject({ name: 'AbortError' })
    expect(terminate).toHaveBeenCalledOnce()
  })
  it.each([
    ['timeout', 'timed out'],
    ['crash', 'OrcaSlicer stopped'],
    ['message', 'Cannot read'],
    ['transfer', 'Cannot post'],
  ])(
    'cleans up after a worker %s and ignores late results',
    async (mode, message) => {
      vi.useFakeTimers()
      const terminate = vi.fn()
      const progress = vi.fn()
      let crash = () => {}
      let late = () => {}
      vi.stubGlobal(
        'Worker',
        class {
          terminate = terminate
          onmessage?: (event: { data: unknown }) => void
          onerror?: () => void
          onmessageerror?: () => void
          postMessage() {
            crash = () => {
              if (mode === 'crash') this.onerror?.()
              if (mode === 'message') this.onmessageerror?.()
            }
            late = () => {
              this.onmessage?.({ data: { type: 'progress', stage: 'Late' } })
              this.onmessage?.({ data: { type: 'done' } })
            }
            if (mode === 'transfer') throw new Error('Cannot post')
          }
        }
      )
      const controller = new AbortController()
      const task = runSlice(input(), controller.signal, progress)
      const assertion = expect(task).rejects.toThrow(message)
      crash()
      vi.advanceTimersByTime(240_001)
      await assertion
      late()
      crash()
      controller.abort()
      expect(terminate).toHaveBeenCalledOnce()
      expect(progress).not.toHaveBeenCalled()
      expect(vi.getTimerCount()).toBe(0)
    }
  )
})
