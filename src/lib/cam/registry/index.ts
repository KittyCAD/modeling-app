import { contribute, factory } from 'plankton'
import { defineEditorArea } from '@src/lib/editors/areas'
import { workspaceAreasFacet } from '@src/lib/editors/registry/contract'
import { kclEditorsExtension } from '@src/lib/kcl/registry'
import { withProjectShellFeature } from '@src/lib/projectSession/next/feature'
import { CamArea } from '@src/lib/cam/CamArea'

const camExtension = factory({
  dependencies: { kcl: kclEditorsExtension },
  create: ({ kcl }) => {
    const area = defineEditorArea(() => kcl)({
      id: 'cam.step',
      label: 'CAM',
      icon: 'model',
      priority: -100,
      matches: ({ src }) => /\.(step|stp|kcl)$/i.test(src),
      Component: CamArea,
    })
    return { items: [contribute(workspaceAreasFacet, () => area)] }
  },
})

export default withProjectShellFeature(camExtension, 'cam.areas')
