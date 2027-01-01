import { act, renderHook } from '@testing-library/react'
import { useState } from 'react'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type {
  DialogField,
  SelectionArgument,
} from '@src/components/ModelingDialog/arguments'
import { useDialogSelection } from '@src/components/ModelingDialog/useDialogSelection'
import type { Selections } from '@src/machines/modelingSharedTypes'
import { buildTheWorldAndNoEngineConnection } from '@src/unitTestUtils'

let world: Awaited<ReturnType<typeof buildTheWorldAndNoEngineConnection>>

beforeAll(async () => {
  world = await buildTheWorldAndNoEngineConnection()
})

afterAll(() => {
  world.commandBarActor.stop()
  world.settingsActor.stop()
  world.engineCommandManager.tearDown({
    route: 'user-requested',
    initiatedBy: 'client',
  })
})

function faces(...ids: string[]): Selections {
  return {
    graphSelections: ids.map((face_id) => ({
      entityRef: { type: 'face', face_id },
    })),
    otherSelections: [],
  }
}

const EMPTY_SELECTIONS: Selections = {
  graphSelections: [],
  otherSelections: [],
}

it('updates only the chosen field and synchronizes the scene only for the active field', () => {
  const arg: SelectionArgument = {
    inputType: 'selection',
    required: false,
    selectionTypes: ['wall'],
    multiple: true,
  }
  const context = world.commandBarActor.getSnapshot().context
  const fields: DialogField[] = [
    { name: 'first', arg, required: false },
    { name: 'second', arg, required: false },
  ]
  const send = vi.fn()
  const { result } = renderHook(() => {
    const [values, setValues] = useState<Record<string, unknown>>({
      second: faces('other'),
    })
    // After coercion, the face collector must reject the default plane
    // without losing the accepted faces when it synchronizes the scene.
    const [scene, setScene] = useState<Selections>({
      ...faces('one', 'two'),
      otherSelections: [{ name: 'XY', id: 'plane' }],
    })
    return {
      ...useDialogSelection({
        context,
        fields,
        values,
        save: (name, value) =>
          setValues((previous) => ({ ...previous, [name]: value })),
        selectionRanges: scene,
        kclManager: world.kclManager,
        wasmPromise: world.kclManager.wasmInstancePromise,
        modelingSend: (event) => {
          send(event)
          if (
            event.type === 'Set selection' &&
            event.data.selectionType === 'completeSelection'
          )
            setScene(event.data.selection)
        },
      }),
      scene,
    }
  })

  expect(result.current.scene).toEqual(faces('one', 'two'))
  act(() => result.current.select('second', arg))
  send.mockClear()
  act(() => result.current.update('first', faces('two')))
  expect(send).not.toHaveBeenCalled()
  expect(result.current.scene).toEqual(faces('other'))
  expect(result.current.draft.first).toEqual(faces('two'))

  act(() => result.current.select('first', arg))
  expect(result.current.scene).toEqual(faces('two'))
  act(() => result.current.update('first', faces()))
  expect(result.current.scene).toEqual(faces())
  act(() => result.current.select('second', arg))
  expect(result.current.scene).toEqual(faces('other'))
  act(() => result.current.select('first', arg))
  expect(result.current.scene).toEqual(faces())
})

it('clears an active field when it becomes hidden', () => {
  const arg: SelectionArgument = {
    inputType: 'selection',
    required: false,
    selectionTypes: ['wall'],
    multiple: false,
  }
  const context = world.commandBarActor.getSnapshot().context
  const send = vi.fn()
  const { result, rerender } = renderHook(
    ({ fields }: { fields: DialogField[] }) =>
      useDialogSelection({
        context,
        fields,
        values: {},
        save: vi.fn(),
        selectionRanges: faces('one'),
        kclManager: world.kclManager,
        wasmPromise: world.kclManager.wasmInstancePromise,
        modelingSend: send,
      }),
    { initialProps: { fields: [{ name: 'edge', arg, required: false }] } }
  )

  act(() => result.current.select('edge', arg))
  expect(result.current.activeName).toBe('edge')
  rerender({ fields: [] })
  expect(result.current.activeName).toBeUndefined()
  expect(result.current.draft).toEqual({})
})

it('clears stale viewport selection on first selection activation while editing', () => {
  const arg: SelectionArgument = {
    inputType: 'selection',
    required: true,
    selectionTypes: ['wall'],
    multiple: false,
    dialog: { allowSelectionEdit: true },
  }
  const base = world.commandBarActor.getSnapshot().context
  const context = {
    ...base,
    argumentsToSubmit: { nodeToEdit: {}, edge: undefined },
  }
  const send = vi.fn()
  const { result } = renderHook(() =>
    useDialogSelection({
      context,
      fields: [{ name: 'edge', arg, required: true }],
      values: {},
      save: vi.fn(),
      selectionRanges: faces('stale'),
      kclManager: world.kclManager,
      wasmPromise: world.kclManager.wasmInstancePromise,
      modelingSend: send,
    })
  )

  act(() => result.current.select('edge', arg))
  expect(send).toHaveBeenLastCalledWith({
    type: 'Set selection',
    data: { selectionType: 'completeSelection', selection: EMPTY_SELECTIONS },
  })
})
