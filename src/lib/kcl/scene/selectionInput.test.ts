import { signal } from '@preact/signals-core'
import { createSceneSelection } from '@src/lib/kcl/scene/selection'
import { attachSceneSelectionInput } from '@src/lib/kcl/scene/selectionAdapter'
import type { KeymapService } from '@src/registry/contracts/keymap'
import { expect, it, vi } from 'vitest'

it('selects on primary click, ignores camera drags, and releases input on detach', async () => {
  const pick = vi.fn(async () => ({
    reference: { type: 'region' as const, region_id: 'profile' },
  }))
  const selection = createSceneSelection({ pick, present: async () => {} }, [
    'region',
  ])
  selection.setModel({ sceneId: Symbol(), executionId: Symbol() })
  const canvas = document.createElement('canvas')
  const controls = { wasDragging: false, hoverPickingDisabled: false }
  const detach = attachSceneSelectionInput(canvas, controls, selection)
  const click = () => {
    canvas.dispatchEvent(new PointerEvent('pointerdown', { button: 0 }))
    canvas.dispatchEvent(
      new PointerEvent('pointerup', { button: 0, clientX: 20, clientY: 30 })
    )
  }
  try {
    canvas.dispatchEvent(
      new PointerEvent('pointerup', { button: 0, clientX: 20, clientY: 30 })
    )
    expect(selection.selected.peek()).toEqual([])
    click()
    await vi.waitFor(() => expect(selection.selected.peek()).toHaveLength(1))
    controls.wasDragging = true
    click()
    controls.wasDragging = false
    canvas.dispatchEvent(new PointerEvent('pointerup', { button: 2 }))
    canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(selection.selected.peek()).toEqual([])
    expect(pick).toHaveBeenCalledOnce()
    detach()
    click()
    await Promise.resolve()
    expect(pick).toHaveBeenCalledOnce()
    expect(canvas.getAttribute('tabindex')).toBeNull()
  } finally {
    detach()
    selection.dispose()
  }
})

it('uses the current keymap provider for the next click on an attached canvas', async () => {
  const pick = vi.fn(async () => ({
    reference: { type: 'region' as const, region_id: 'profile' },
  }))
  const selection = createSceneSelection({ pick, present: async () => {} }, [
    'region',
  ])
  selection.setModel({ sceneId: Symbol(), executionId: Symbol() })

  const matchOn = (ctrlKey: boolean): Pick<KeymapService, 'matchClick'> => ({
    matchClick: (event) =>
      event.ctrlKey === ctrlKey
        ? {
            id: 'zds.selection.toggle',
            title: 'Toggle selection',
            command: 'zds.selection.toggle',
            keystrokes: [ctrlKey ? 'ctrl+click' : 'click'],
            source: 'User',
          }
        : undefined,
  })

  const provider = signal(matchOn(false))
  const canvas = document.createElement('canvas')
  const detach = attachSceneSelectionInput(
    canvas,
    { wasDragging: false, hoverPickingDisabled: false },
    selection,
    () => provider.peek()
  )
  const click = (ctrlKey = false) => {
    canvas.dispatchEvent(new PointerEvent('pointerdown', { ctrlKey }))
    canvas.dispatchEvent(new PointerEvent('pointerup', { ctrlKey }))
  }
  try {
    click()
    await vi.waitFor(() => expect(selection.selected.peek()).toHaveLength(1))
    provider.value = matchOn(true)
    click()
    expect(pick).toHaveBeenCalledOnce()
    click(true)
    await vi.waitFor(() => expect(selection.selected.peek()).toEqual([]))
  } finally {
    detach()
    selection.dispose()
  }
})

it('discards a click when its press belonged to a different selection owner', async () => {
  const pick = vi.fn(async () => ({
    reference: { type: 'region' as const, region_id: 'profile' },
  }))
  const selection = createSceneSelection({ pick, present: async () => {} }, [
    'region',
  ])
  selection.setModel({ sceneId: Symbol(), executionId: Symbol() })
  const canvas = document.createElement('canvas')
  const detach = attachSceneSelectionInput(
    canvas,
    { wasDragging: false, hoverPickingDisabled: false },
    selection
  )
  try {
    canvas.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1 }))
    selection.setFilter(['region'])
    canvas.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1 }))
    canvas.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 2 }))
    canvas.dispatchEvent(
      new PointerEvent('pointerup', { pointerId: 2, clientX: 42 })
    )
    await vi.waitFor(() => expect(selection.selected.peek()).toHaveLength(1))
    expect(pick.mock.calls).toEqual([[{ clientX: 42, clientY: 0 }]])
  } finally {
    detach()
    selection.dispose()
  }
})

it('leaves Escape and hover owned by an open dialog', async () => {
  const selection = createSceneSelection(
    {
      pick: async () => ({
        reference: { type: 'region', region_id: 'profile' },
      }),
      present: async () => {},
    },
    ['region']
  )
  selection.setModel({ sceneId: Symbol(), executionId: Symbol() })
  await selection.pick({ clientX: 0, clientY: 0 })
  const canvas = document.createElement('canvas')
  const controls = { wasDragging: false, hoverPickingDisabled: false }
  const detach = attachSceneSelectionInput(canvas, controls, selection)
  const argument = {
    id: 'profiles',
    filter: ['region' as const],
    multiple: true,
    value: signal(selection.selected.peek()),
    accepts: () => true,
    setValue: vi.fn(),
  }
  const dialog = selection.beginPicking({ arguments: [argument] })
  if (dialog instanceof Error) throw dialog
  try {
    expect(controls.hoverPickingDisabled).toBe(true)
    canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(selection.selected.peek()).toHaveLength(1)
    dialog.activate('profiles')
    expect(controls.hoverPickingDisabled).toBe(false)
    dialog.close()
    expect(controls.hoverPickingDisabled).toBe(false)
  } finally {
    detach()
    selection.dispose()
  }
})
