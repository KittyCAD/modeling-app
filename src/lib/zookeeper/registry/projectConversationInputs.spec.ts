import { createModelingEditor } from '@src/lib/kcl/modeling/document'
import { computed, signal } from '@preact/signals-core'
import { provide, Registry } from 'plankton'
import { expect, it } from 'vitest'
import type { EditorViewInstance } from '@src/lib/editors/registry/contract'
import { openMachineTestView } from '@src/lib/kcl/machine/hostTestUtils'
import { modelingViewContextsService } from '@src/lib/kcl/registry/contract'
import { projectConversationInputs } from '@src/lib/zookeeper/registry/projectConversationInputs'

it('lends the conversation a model only while its exact view is active and registered', async () => {
  const registry = new Registry()
  const inputs = projectConversationInputs(registry)
  const { owner, view, behavior, dispose } = await openMachineTestView()
  const modeling = behavior.view
  const code = { ...modeling, id: Symbol() }
  const active = signal<EditorViewInstance>(modeling)
  const current = computed(() => inputs.documentFor(active.value))
  try {
    expect(current.value).toBeUndefined()
    const editor = createModelingEditor(owner.model)
    expect(editor).not.toHaveProperty('engineCommandManager')
    expect(editor).not.toHaveProperty('wasmInstancePromise')
    expect(editor).not.toHaveProperty('modelingState')
    expect(editor).not.toHaveProperty('close')
    const context = {
      ...view.context,
      document: signal({
        editor,
        signal: owner.signal,
        selectionRanges: computed(
          () => owner.modelingSnapshot.value.context.selectionRanges
        ),
      }),
    }
    await registry.configure([
      provide(
        modelingViewContextsService,
        signal(new Map([[modeling, context]]))
      ),
    ])
    expect(current.value?.editor).toBe(editor)
    active.value = code
    expect(current.value).toBeUndefined()
    active.value = modeling
    expect(current.value?.editor).toBe(editor)
    await registry.configure([])
    expect(current.value).toBeUndefined()
  } finally {
    await registry.dispose()
    await dispose()
  }
})
