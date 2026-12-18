import { createElement, lazy, Suspense } from 'react'
import { contribute, factory } from 'plankton'
import { observations as fileInputs } from '@src/registry/contracts/fileOperations'
import { observations as sessionInputs } from '@src/registry/contracts/projectSession'
import { observeService } from '@src/registry/inputs'
import { zookeeperQuickPromptService } from '@src/lib/zookeeper/registry/contract'
import { pageEngine } from '@src/lib/javascriptPages/engine'
import { DefaultLayoutToolbarID } from '@src/lib/layout/configs/default'
import {
  layoutAreaLibraryFacet,
  layoutContributionsFacet,
} from '@src/lib/layout/registry/contract'
import { LayoutType, type LayoutContribution } from '@src/lib/layout/types'

const Pane = lazy(() => import('../AssemblyGuidePane'))
const id = 'assembly-guide'

export const assemblyGuidePane = factory({
  dependencies: {
    engine: pageEngine,
    session: sessionInputs,
    operations: fileInputs,
    zookeeper: observeService(zookeeperQuickPromptService),
  },
  create: ({ engine, session, operations, zookeeper }) => {
    const lifetime = new AbortController()
    const authoring = {
      session: session.projectSession.current,
      operations: operations.fileOperationsService.current,
      zookeeper: zookeeper.current,
      lifetime: lifetime.signal,
    }
    return {
      dispose: () => lifetime.abort(),
      items: [
        contribute(layoutAreaLibraryFacet, () => ({
          [id]: {
            hide: () => false,
            Component: (props) =>
              createElement(
                Suspense,
                { fallback: null },
                createElement(Pane, { ...props, engine, authoring })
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
    }
  },
})
