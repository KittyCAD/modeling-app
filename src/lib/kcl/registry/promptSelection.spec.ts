import { signal } from '@preact/signals-core'
import { Registry } from 'plankton'
import { expect, it } from 'vitest'
import { composerAttachmentsFacet } from '@src/lib/composer/registry/contract'
import { openMachineTestView } from '@src/lib/kcl/machine/hostTestUtils'
import { createModelingEditor } from '@src/lib/kcl/modeling/document'
import {
  modelingSelectionAttachment,
  promptSelection,
} from '@src/lib/kcl/registry/promptSelection'
import type { Selections } from '@src/machines/modelingSharedTypes'

it('contributes only the active modeling document’s live selections', async () => {
  const registry = new Registry()
  const { owner, behavior, dispose } = await openMachineTestView()
  const group = behavior.view
  const selectionRanges = signal<Selections>({
    graphSelections: [],
    otherSelections: [],
  })
  const lifetime = new AbortController()
  const doc = {
    editor: createModelingEditor(owner.model),
    signal: lifetime.signal,
    selectionRanges,
  }
  try {
    await registry.configure([
      modelingSelectionAttachment((view) => (view === group ? doc : undefined)),
    ])
    const [source] = registry.get(composerAttachmentsFacet)
    const pin = () => source.automatic?.(group, 'conversation')
    expect(pin()).toBeUndefined()
    selectionRanges.value = { graphSelections: [], otherSelections: ['x-axis'] }
    const active = pin()
    expect(active?.label).toBeTruthy()
    expect(
      promptSelection({
        files: [],
        references: active && 'reference' in active ? [active.reference] : [],
      })
    ).toBe(selectionRanges.value)
    expect(
      source.automatic?.({ ...group, id: Symbol() }, 'palette')
    ).toBeUndefined()
    lifetime.abort()
    expect(pin()).toBeUndefined()
  } finally {
    await registry.dispose()
    await dispose()
  }
})
