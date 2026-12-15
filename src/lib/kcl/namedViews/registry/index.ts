import { factory } from 'plankton'
import { editorsService } from '@src/lib/editors/registry/contract'
import { createNamedViewsEditorMode } from '@src/lib/kcl/namedViews/editorView'
import { modelingPaneTarget } from '@src/lib/kcl/registry/modelingPaneTarget'
import { isErr, reportRejection } from '@src/lib/trap'
import { observeService } from '@src/registry/inputs'

export const namedViewsEditorMode = factory({
  dependencies: {
    paneTarget: modelingPaneTarget,
    editors: observeService(editorsService),
  },
  create: ({ paneTarget, editors }) => ({
    exports: createNamedViewsEditorMode(paneTarget, (instance) => {
      const result = editors.required().setView(instance.id, 'kcl.modeling')
      if (isErr(result)) reportRejection(result)
    }),
  }),
})
