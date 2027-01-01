import {
  layoutAreaLibraryFacet,
  layoutContributionsFacet,
} from '@src/lib/layout/registry/contract'
import { type AreaTypeComponentProps, LayoutType } from '@src/lib/layout/types'
import { contribute } from 'plankton'
import { lazy, Suspense } from 'react'

const LegacyModelTreePane = lazy(
  () => import('@src/lib/modelTree/LegacyModelTreePane')
)
const paneId = 'ifc-model-tree'

export const legacyModelTreeExtension = [
  contribute(layoutAreaLibraryFacet, () => ({
    [paneId]: {
      hide: () => false,
      Component: (props: AreaTypeComponentProps) => (
        <Suspense fallback={<output>Opening Model Tree…</output>}>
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
]
