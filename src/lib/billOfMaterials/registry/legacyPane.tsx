import { DefaultLayoutToolbarID } from '@src/lib/layout/configs/default'
import {
  layoutAreaLibraryFacet,
  layoutContributionsFacet,
} from '@src/lib/layout/registry/contract'
import { LayoutType, type AreaTypeComponentProps } from '@src/lib/layout/types'
import { observations as sessionInputs } from '@src/registry/contracts/projectSession'
import { contribute, factory } from 'plankton'
import { lazy, Suspense } from 'react'

const LegacyBillOfMaterialsPane = lazy(
  () => import('@src/lib/billOfMaterials/LegacyBillOfMaterialsPane')
)

export const legacyPane = factory({
  dependencies: { session: sessionInputs },
  create: ({ session }) => ({
    items: [
      contribute(layoutAreaLibraryFacet, () => ({
        bom: {
          hide: () => false,
          Component: ({ layout, onClose }: AreaTypeComponentProps) => (
            <Suspense fallback={<output>Preparing bill of materials…</output>}>
              <LegacyBillOfMaterialsPane
                layout={layout}
                getSource={() => {
                  const project =
                    session.projectSession.current.value?.project.value
                  return {
                    editor: project?.executingEditor.value,
                    project: project?.projectIORefSignal.value,
                  }
                }}
                onClose={onClose}
              />
            </Suspense>
          ),
        },
      })),
      contribute(layoutContributionsFacet, () => ({
        id: 'bill-of-materials',
        kind: 'area' as const,
        pane: {
          id: 'bom',
          label: 'Bill of materials',
          type: LayoutType.Simple as const,
          areaType: 'bom',
          icon: 'clipboard' as const,
        },
        placement: {
          targetPaneId: DefaultLayoutToolbarID.Left,
          afterId: 'files',
        },
      })),
    ],
  }),
})
