import { signal } from '@preact/signals-core'
import { modelingTestContext } from '@src/lib/kcl/modeling/testContext'
import {
  readSolid,
  readVisibleSolids,
  type SolidSource,
  trackSolidSource,
} from '@src/lib/kcl/scene/solidMeshes'
import { describe, expect, it, vi } from 'vitest'

function body() {
  const data = new Uint8Array(134)
  const reader = new DataView(data.buffer)
  reader.setUint32(80, 1, true)
  ;[-24, 10, -5, 24, 10, 0, 5, 14, 1].forEach((v, i) => {
    reader.setFloat32(96 + i * 4, v, true)
  })
  return data
}
function scene() {
  const send = vi.fn<SolidSource['send']>(async (cmd) => {
    if (cmd.type === 'export3d') {
      return {
        success: true,
        resp: {
          type: 'export',
          data: { files: [{ name: 'part.stl', contents: body() }] },
        },
      }
    }
    const data =
      cmd.type === 'scene_get_entity_ids'
        ? { entity_ids: [['a', 'b', 'c', 'd']] }
        : cmd.type === 'object_is_hidden'
          ? { hidden: ['visible', 'hidden', 'visible', 'visible'] }
          : { body_type: cmd.object_id === 'c' ? 'surface' : 'solid' }
    return {
      success: true,
      resp: {
        type: 'modeling',
        data: { modeling_response: { type: cmd.type, data } },
      },
    }
  })
  return {
    send,
    current: () => true,
    names: new Map([
      ['d', 'base'],
      ['a', 'cap'],
    ]),
    file: 'test.kcl',
    document: 'test.kcl',
  }
}
describe('Visible solids', () => {
  it('keeps world coordinates and rejects malformed bytes and non-finite input', () => {
    const bytes = body()
    expect(readSolid(bytes, 'x', 'part')).toMatchObject({
      min: [-24, 10, -5],
      max: [24, 14, 1],
    })
    expect(readSolid(bytes.slice(0, 100), 'x', 'part')).toBeInstanceOf(Error)
    new DataView(bytes.buffer).setFloat32(96, NaN, true)
    expect(readSolid(bytes, 'x', 'part')).toBeInstanceOf(Error)
  })
  it('exports only visible solids with explicit IDs in source order', async () => {
    const source = scene()
    const value = await readVisibleSolids(
      source,
      new AbortController().signal,
      vi.fn()
    )
    expect(value.parts.map((p) => p.label)).toEqual(['base', 'cap'])
    expect(
      source.send.mock.calls.flatMap(([cmd]) =>
        cmd.type === 'export3d' ? [cmd.entity_ids] : []
      )
    ).toEqual([['d'], ['a']])
  })
  it('identifies the failed STL body and never accepts a partial assembly', async () => {
    const source = scene()
    const original = source.send
    const send: SolidSource['send'] = async (cmd) => {
      if (cmd.type === 'export3d' && cmd.entity_ids?.[0] === 'a') {
        return { success: false }
      }
      return original(cmd)
    }
    await expect(
      readVisibleSolids(
        { ...source, send },
        new AbortController().signal,
        vi.fn()
      )
    ).rejects.toThrow('could not export cap as STL')
  })
  it('never finishes a previous project after a switch', async () => {
    const source = scene()
    const value = readVisibleSolids(
      source,
      new AbortController().signal,
      vi.fn()
    )
    source.current = () => false
    await expect(value).rejects.toThrow('changed')
    expect(source.send).toHaveBeenCalledTimes(1)
  })
  it('cancels before any remaining export', async () => {
    const source = scene()
    const controller = new AbortController()
    await expect(
      readVisibleSolids(source, controller.signal, () => controller.abort())
    ).rejects.toThrow()
    expect(
      source.send.mock.calls.some(([cmd]) => cmd.type === 'export3d')
    ).toBe(false)
  })
})

describe('Solid view selection', () => {
  it('preserves the source when focus returns to the same pane', () => {
    const first = modelingTestContext()
    const focus = signal([first.context])
    try {
      const source = trackSolidSource(
        new AbortController().signal,
        () => focus.value[0]
      )
      const before = source.value
      expect(before?.current()).toBe(true)
      focus.value = [first.context]
      expect(source.value).toBe(before)
      expect(before?.current()).toBe(true)
    } finally {
      first.dispose()
    }
  })

  it('invalidates an old read across a pane switch or project close', () => {
    const first = modelingTestContext()
    const second = modelingTestContext()
    const lifetime = new AbortController()
    const focus = signal(first.context)
    try {
      const source = trackSolidSource(lifetime.signal, () => focus.value)
      const before = source.value
      expect(before?.current()).toBe(true)
      focus.value = second.context
      expect(before?.current()).toBe(false)
      const next = source.value
      expect(next?.current()).toBe(true)
      lifetime.abort()
      expect(next?.current()).toBe(false)
    } finally {
      first.dispose()
      second.dispose()
    }
  })

  it('rejects stale or preview geometry and rereads a new execution in the same view', () => {
    const first = modelingTestContext()
    try {
      const source = trackSolidSource(
        new AbortController().signal,
        () => first.context
      )
      const before = source.value
      expect(before?.current()).toBe(true)
      first.resource.selection.setModel({
        sceneId: Symbol(),
        executionId: Symbol(),
      })
      expect(before?.current()).toBe(false)
      expect(source.value).not.toBe(before)
      expect(source.value?.current()).toBe(true)
      first.preview.value = true
      expect(source.value).toBeUndefined()
      first.preview.value = false
      expect(source.value?.current()).toBe(true)
      first.areaState.value = { ...first.areaState.value, stale: true }
      expect(source.value).toBeUndefined()
    } finally {
      first.dispose()
    }
  })
})
