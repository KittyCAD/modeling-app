import { signal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { getActionButtonClasses } from '@src/components/actionButtonStyles'
import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'
import { defineEditorArea } from '@src/lib/editors/areas'
import type { ModelingBehavior } from '@src/lib/kcl/modeling/behavior'

export function createDebugArea(
  enabled: () => boolean,
  openModeling: (instance: EditorAreaGroup) => void
) {
  const owners = new WeakMap<EditorAreaGroup, ReturnType<typeof createSlot>>()
  function createSlot() {
    return signal<Pick<ModelingBehavior, 'presentation'> | undefined>()
  }
  function slot(instance: EditorAreaGroup) {
    const existing = owners.get(instance)
    if (existing) return existing
    const owner = createSlot()
    owners.set(instance, owner)
    return owner
  }
  return {
    contribution: defineEditorArea(({ instance }) => ({
      owner: slot(instance),
      openModeling: () => openModeling(instance),
    }))({
      id: 'kcl.debug',
      zookeeper: { placement: 'bottom' },
      enabled,
      label: 'Debug',
      icon: 'bug',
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
            <button
              type="button"
              className={getActionButtonClasses({
                variant: 'primary',
                size: 'sm',
              })}
              onClick={context.openModeling}
            >
              Open Modeling
            </button>
          </div>
        )
      },
    }),
    attach(
      instance: EditorAreaGroup,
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
