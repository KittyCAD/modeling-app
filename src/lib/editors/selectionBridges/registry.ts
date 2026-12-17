import { signal, effect } from '@preact/signals-core'
import { factory, provide } from 'plankton'
import { observe } from '@src/registry/inputs'
import {
  editorSelectionBridgeDefinitions,
  editorSelectionEndpointsService,
  editorSelectionLinksService,
} from '@src/lib/editors/selectionBridges/contract'
import { createEditorSelectionBridges } from '@src/lib/editors/selectionBridges/links'

export default factory({
  key: 'editors.selection-bridges',
  dependencies: { definitions: observe(editorSelectionBridgeDefinitions) },
  create: ({ definitions }) => {
    const current = signal<typeof definitions.value>([])
    const owner = createEditorSelectionBridges(current)
    return {
      exports: owner,
      start: () =>
        effect(() => {
          current.value = definitions.value
        }),
      items: [
        provide(editorSelectionLinksService, owner.links),
        provide(editorSelectionEndpointsService, owner.registrations),
      ],
      dispose: owner.dispose,
    }
  },
})
