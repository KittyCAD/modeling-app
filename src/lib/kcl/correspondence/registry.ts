import { lineHighlightField } from '@src/editor/highlightextension'
import { codeCursor } from '@src/lib/kcl/machine/codeSketch'
import { factory, contribute, provide } from 'plankton'

import routing from '@src/lib/editors/selectionBridges/registry'
import { editorSelectionBridgeDefinitions } from '@src/lib/editors/selectionBridges/contract'
import { codeEditorsExtensionFacet } from '@src/lib/editors/registry/contract'
import { createCorrespondenceBridge } from '@src/lib/kcl/correspondence/bridge'
import { correspondenceCodeExtension } from '@src/lib/kcl/correspondence/codeExtension'
import {
  kclSelectionBridge,
  kclCorrespondenceEndpointsService,
  kclCorrespondenceStatusService,
} from '@src/lib/kcl/correspondence/contract'

export default factory({
  key: 'kcl.correspondence',
  dependencies: { routing },
  create: ({ routing }) => {
    const owner = createCorrespondenceBridge(routing)
    return {
      exports: owner.registrations,
      items: [
        contribute(editorSelectionBridgeDefinitions, () => kclSelectionBridge),
        contribute(codeEditorsExtensionFacet, () => ({
          id: 'editors.kcl-correspondence',
          lifetime: 'attached' as const,
          matches: ({ languageId }) => languageId === 'kcl',
          extensions: (host) => [
            codeCursor,
            lineHighlightField,
            correspondenceCodeExtension(host, owner.registrations),
          ],
        })),
        provide(kclCorrespondenceEndpointsService, owner.registrations),
        provide(kclCorrespondenceStatusService, owner.service),
      ],
      dispose: owner.dispose,
    }
  },
})
