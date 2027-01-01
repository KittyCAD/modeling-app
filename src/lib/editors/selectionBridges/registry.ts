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
    const owner = createEditorSelectionBridges(definitions)
    return {
      exports: owner,
      start: owner.watchDefinitions,
      items: [
        provide(editorSelectionLinksService, owner.links),
        provide(editorSelectionEndpointsService, owner.registrations),
      ],
      dispose: owner.dispose,
    }
  },
})
