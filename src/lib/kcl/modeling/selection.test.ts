import { computed, signal } from '@preact/signals-core'
import { expect, it, vi } from 'vitest'
import {
  createActiveSelection,
  type SelectionSource,
  type ActiveSelectionItem,
} from '@src/lib/kcl/modeling/selection'
import { createSceneSelection } from '@src/lib/kcl/scene/selection'

function sceneSelection() {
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
  return selection
}

function selectionSource(
  scene: ReturnType<typeof sceneSelection>
): SelectionSource {
  return {
    items: computed(() =>
      scene.displayed.value.map((value) => ({ kind: 'model' as const, value }))
    ),
    canClear: computed(
      () => scene.displayed.value.length > 0 && scene.pickingEnabled.value
    ),
    clear: () => scene.clear(),
  }
}

it('reads and clears the ordinary scene selection without another selection store', async () => {
  const scene = sceneSelection()
  const selection = createActiveSelection(() => selectionSource(scene))
  try {
    expect(selection.canClear.peek()).toBe(false)
    await scene.pick({ clientX: 1, clientY: 2 })
    expect(selection.items.peek()).toEqual([
      { kind: 'model', value: scene.displayed.peek()[0] },
    ])
    expect(selection.canClear.peek()).toBe(true)
    selection.clear()
    expect(scene.selected.peek()).toEqual([])
    expect(selection.items.peek()).toEqual([])
  } finally {
    scene.dispose()
  }
})

it('forwards selection controls to the active owner and restores the unchanged scene selection when it leaves', async () => {
  const scene = sceneSelection()
  const owner = signal<SelectionSource | undefined>(undefined)
  const modeling = selectionSource(scene)
  const selection = createActiveSelection(() => owner.value ?? modeling)
  try {
    await scene.pick({ clientX: 1, clientY: 2 })
    const saved = selection.items.peek()
    const clear = vi.fn()
    const active: SelectionSource = {
      items: signal<readonly ActiveSelectionItem[]>([]),
      canClear: signal(true),
      clear,
    }
    owner.value = active
    expect(selection.items.peek()).toEqual([])
    selection.clear()
    expect(clear).toHaveBeenCalledOnce()
    expect(scene.selected.peek()).toHaveLength(1)
    owner.value = undefined
    expect(selection.items.peek()).toEqual(saved)
    expect(selection.canClear.peek()).toBe(true)
  } finally {
    scene.dispose()
  }
})

it('has no selection controls before a scene opens or after it closes', async () => {
  const scene = sceneSelection()
  const current = signal<typeof scene | undefined>(undefined)
  const selection = createActiveSelection(
    () => current.value && selectionSource(current.value)
  )
  try {
    expect(selection.items.peek()).toEqual([])
    expect(selection.canClear.peek()).toBe(false)
    selection.clear()
    current.value = scene
    await scene.pick({ clientX: 1, clientY: 2 })
    expect(selection.canClear.peek()).toBe(true)
    current.value = undefined
    expect(selection.items.peek()).toEqual([])
    expect(selection.canClear.peek()).toBe(false)
    selection.clear()
  } finally {
    scene.dispose()
  }
})
