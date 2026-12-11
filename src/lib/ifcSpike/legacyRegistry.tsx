import { contribute, factory } from 'plankton'
import { lazy, Suspense } from 'react'
import {
  layoutAreaLibraryFacet,
  layoutContributionsFacet,
} from '@src/lib/layout/registry/contract'
import { LayoutType, type AreaTypeComponentProps } from '@src/lib/layout/types'

const LegacyModelTreePane = lazy(
  () => import('@src/lib/ifcSpike/LegacyModelTreePane')
)
const paneId = 'ifc-model-tree'

export const legacyModelTreeExtension = factory({
  key: 'ifc.legacy-model-tree',
  create: () => ({
    items: [
      contribute(layoutAreaLibraryFacet, () => ({
        [paneId]: {
          hide: () => false,
          Component: (props: AreaTypeComponentProps) => (
            <Suspense fallback={<p role="status">Opening Model Tree…</p>}>
              <LegacyModelTreePane {...props} />
            </Suspense>
          ),
        },
      })),
      contribute(layoutContributionsFacet, () => ({
        id: paneId,
        kind: 'area' as const,
        placement: { targetPaneId: 'left-toolbar' },
        pane: {
          id: paneId,
          label: 'Model Tree',
          icon: 'fileExplorer' as const,
          type: LayoutType.Simple as const,
          areaType: paneId,
        },
      })),
    ],
  }),
})
