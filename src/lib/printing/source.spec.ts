import type { KclValueView } from '@src/lang/wasm'
import { modelingTestContext } from '@src/lib/kcl/modeling/testContext'
import {
  printSelection,
  selectedName,
  viewSource,
} from '@src/lib/printing/source'
import { describe, expect, it } from 'vitest'

function solid(id: string, startCapId: string): KclValueView {
  return {
    type: 'Solid',
    value: {
      type: 'Solid',
      id,
      artifactId: 'sweep-' + id,
      originalId: id,
      topologyId: id,
      value: [],
      sketch: { creatorType: 'procedural' },
      startCapId,
      endCapId: null,
      sectional: false,
      units: 'mm',
    },
  }
}

describe('selection across a printing workspace switch', () => {
  const variables = { knob: solid('a', 'top'), shaft: solid('b', 'end') }
  it('finds the KCL variable for the selected solid or its face', () => {
    expect(selectedName(variables, { type: 'solid3d', solid3d_id: 'a' })).toBe(
      'knob'
    )
    expect(selectedName(variables, { type: 'face', face_id: 'end' })).toBe(
      'shaft'
    )
  })
  it('matches a Feature Tree sweep even when its engine ID is different', () => {
    expect(
      selectedName(variables, { type: 'solid3d', solid3d_id: 'sweep-a' })
    ).toBe('knob')
  })
  it('leaves missing or ambiguous picks for the user to choose', () => {
    expect(
      selectedName(variables, { type: 'solid3d', solid3d_id: 'gone' })
    ).toBeUndefined()
    expect(
      selectedName(
        { ...variables, copy: solid('c', 'top') },
        { type: 'face', face_id: 'top' }
      )
    ).toBeUndefined()
  })
})

it('rebinds the tree selection to the current body only for the original unchanged file', () => {
  const { context, resource, dispose } = modelingTestContext()
  const { selection, runtime } = resource
  const picks = selection.handoff()
  const active = () => true
  try {
    runtime.state.value = {
      ...runtime.state.value,
      variables: { shaft: solid('a', 'cap') },
    }
    picks.observe([{ type: 'solid3d', solid3d_id: 'sweep-a' }], ['solid3d'])
    const before = viewSource(context, active)
    expect(before?.selected).toEqual([{ type: 'solid3d', solid3d_id: 'a' }])
    const initial = printSelection(context)
    expect(initial?.name).toBe('shaft')
    if (!initial) throw new Error('Missing print selection')
    selection.setModel({ sceneId: Symbol(), executionId: Symbol() })
    runtime.executionRevision.value++
    runtime.state.value = {
      ...runtime.state.value,
      variables: { shaft: solid('c', 'top'), knob: solid('b', 'base') },
    }
    expect(before?.current()).toBe(false)
    expect(viewSource(context, active, initial)?.selected).toEqual([
      { type: 'solid3d', solid3d_id: 'c' },
    ])
    expect(
      viewSource(context, active, { ...initial, path: 'other.kcl' })?.selected
    ).toEqual([])
    expect(
      viewSource(context, active, { ...initial, contents: 'changed' })?.selected
    ).toEqual([])
    picks.observe([{ type: 'solid3d', solid3d_id: 'b' }], ['solid3d'])
    expect(viewSource(context, active, initial)?.selected).toEqual([
      { type: 'solid3d', solid3d_id: 'b' },
    ])
  } finally {
    picks.release()
    dispose()
  }
})
