import { factory } from 'plankton'
import { editorsService } from '@src/lib/editors/registry/contract'
import { createNamedViewsArea } from '@src/lib/kcl/namedViews/editorView'
import { modelingPaneTarget } from '@src/lib/kcl/registry/modelingPaneTarget'
import { observeService } from '@src/registry/inputs'

export const namedViewsArea = factory({
  dependencies: {
    paneTarget: modelingPaneTarget,
    editors: observeService(editorsService),
  },
  create: ({ paneTarget, editors }) => ({
    exports: createNamedViewsArea(paneTarget, () => editors.required()),
  }),
})
