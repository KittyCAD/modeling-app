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
          matches: ({ languageId }) => languageId === 'kcl',
          extensions: (host) =>
            correspondenceCodeExtension(
              host,
              owner.registrations,
              host.mounted
            ),
        })),
        provide(kclCorrespondenceEndpointsService, owner.registrations),
        provide(kclCorrespondenceStatusService, owner.service),
      ],
      dispose: owner.dispose,
    }
  },
})
