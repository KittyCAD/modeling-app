import { defaultSelectionFilter } from '@src/lib/selectionFilterUtils'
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

it('switches the active filter immediately and restores default picking when the dialog closes', () => {
  const arg: SelectionArgument = {
    inputType: 'selection',
    required: false,
    selectionTypes: ['wall'],
    multiple: true,
    selectionFilter: ['face'],
  }
  const edges: SelectionArgument = { ...arg, selectionFilter: ['edge'] }
  const { result, unmount } = renderHook(() =>
    useDialogSelection({
      context: world.commandBarActor.getSnapshot().context,
      fields: [
        { name: 'face', arg, required: false },
        { name: 'edge', arg: edges, required: false },
      ],
      values: {},
      save: vi.fn(),
      selectionRanges: faces(),
      kclManager: world.kclManager,
      modelingSend: vi.fn(),
    })
  )
  act(() => result.current.select('face', arg))
  expect(world.kclManager.selectionFilter.peek()).toEqual(['face'])
  act(() => result.current.select('edge', edges))
  expect(world.kclManager.selectionFilter.peek()).toEqual(['edge'])
  unmount()
  expect(world.kclManager.selectionFilter.peek()).toEqual(
    defaultSelectionFilter
  )
})
