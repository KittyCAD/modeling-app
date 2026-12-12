import { createElement, lazy, Suspense } from 'react'
import { contribute, factory } from 'plankton'
import { pageEngine } from '@src/lib/javascriptPages/engine'
import { DefaultLayoutToolbarID } from '@src/lib/layout/configs/default'
import {
  layoutAreaLibraryFacet,
  layoutContributionsFacet,
} from '@src/lib/layout/registry/contract'
import { LayoutType, type LayoutContribution } from '@src/lib/layout/types'

import { assemblyGuideSnippet } from '@src/lib/assemblyInstructions/guidePrompt'
import { zookeeperExchangeSnippetsFacet } from '@src/lib/zookeeper/registry/exchangeSnippets'

const Pane = lazy(() => import('../AssemblyGuidePane'))
const id = 'assembly-guide'

export const assemblyGuidePane = factory({
  dependencies: { engine: pageEngine },
  create: ({ engine }) => ({
    items: [
      contribute(zookeeperExchangeSnippetsFacet, () => assemblyGuideSnippet),
      contribute(layoutAreaLibraryFacet, () => ({
        [id]: {
          hide: () => false,
          Component: (props) =>
            createElement(
              Suspense,
              { fallback: null },
              createElement(Pane, { ...props, engine })
            ),
        },
      })),
      contribute(
        layoutContributionsFacet,
        () =>
          ({
            id,
            kind: 'area',
            pane: {
              id,
              label: 'Assembly Guide',
              type: LayoutType.Simple,
              areaType: id,
              icon: 'file',
            },
            placement: {
              targetPaneId: DefaultLayoutToolbarID.Left,
              afterId: 'files',
            },
          }) satisfies LayoutContribution
      ),
    ],
  }),
})
