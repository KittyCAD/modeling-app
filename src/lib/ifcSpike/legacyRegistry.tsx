import { signal } from '@preact/signals-core'
import { contribute, factory } from 'plankton'
import { lazy, Suspense } from 'react'
import {
  layoutAreaLibraryFacet,
  layoutContributionsFacet,
} from '@src/lib/layout/registry/contract'
import { LayoutType, type AreaTypeComponentProps } from '@src/lib/layout/types'
import { engineSceneViewExtensionsFacet } from '@src/registry/contracts/engineScene'

const LegacyModelTreePane = lazy(
  () => import('@src/lib/ifcSpike/LegacyModelTreePane')
)
const paneId = 'ifc-model-tree'

export const legacyModelTreeExtension = factory({
  key: 'ifc.legacy-model-tree',
  create: () => {
    const viewport = signal<HTMLDivElement | null>(null)
    return {
      items: [
        contribute(layoutAreaLibraryFacet, () => ({
          [paneId]: {
            hide: () => false,
            Component: (props: AreaTypeComponentProps) => (
              <Suspense fallback={<p role="status">Opening Model Tree…</p>}>
                <LegacyModelTreePane {...props} viewport={viewport} />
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
        contribute(engineSceneViewExtensionsFacet, () => ({
          id: 'ifc.imported-preview',
          zone: 'overlay' as const,
          wrapperClassName: 'contents',
          Component: () => (
            <div
              className="contents"
              ref={(element) => {
                viewport.value = element
              }}
            />
          ),
        })),
      ],
    }
  },
})
