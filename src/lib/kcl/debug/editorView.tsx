import { signal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import type { EditorViewInstance } from '@src/lib/editors/registry/contract'
import { defineEditorView } from '@src/lib/editors/views'
import type { ModelingBehavior } from '@src/lib/kcl/modeling/behavior'

export function createDebugEditorView(
  enabled: () => boolean,
  openModeling: (instance: EditorViewInstance) => void
) {
  const owners = new WeakMap<
    EditorViewInstance,
    ReturnType<typeof createSlot>
  >()
  function createSlot() {
    return signal<Pick<ModelingBehavior, 'presentation'> | undefined>()
  }
  function slot(instance: EditorViewInstance) {
    const existing = owners.get(instance)
    if (existing) return existing
    const owner = createSlot()
    owners.set(instance, owner)
    return owner
  }
  return {
    contribution: defineEditorView(({ instance }) => ({
      owner: slot(instance),
      openModeling: () => openModeling(instance),
    }))({
      id: 'kcl.debug',
      label: 'Debug',
      priority: -160,
      matches: ({ languageId }) => languageId === 'kcl',
      Component: function DebugEditorView({ context }) {
        useSignals()
        if (!enabled())
          return <p className="p-2">Enable the Debug panel in Settings.</p>
        const Debug = context.owner.value?.presentation.value?.Debug
        return Debug ? (
          <Debug />
        ) : (
          <div className="p-2">
            <button type="button" onClick={context.openModeling}>
              Open Modeling
            </button>
          </div>
        )
      },
    }),
    attach(
      instance: EditorViewInstance,
      behavior: Pick<ModelingBehavior, 'presentation'>
    ) {
      const owner = slot(instance)
      owner.value = behavior
      return () => {
        if (owner.peek() === behavior) owner.value = undefined
      }
    },
  }
}
