import type { ReadonlySignal } from '@preact/signals-core'
import type { PreviewCache } from '@src/lib/kcl/previews/cache'
import {
  DefaultLayoutPaneID,
  DefaultLayoutToolbarID,
} from '@src/lib/layout/configs/default'
import {
  layoutAreaLibraryFacet,
  layoutContributionsFacet,
} from '@src/lib/layout/registry/contract'
import { LayoutType, type LayoutContribution } from '@src/lib/layout/types'
import { contribute } from 'plankton'
import { createElement, lazy, Suspense } from 'react'

const Pane = lazy(() => import('@src/lib/kcl/assemblyMap/AssemblyPane'))
const id = 'assembly-explorer'

export const assemblyPane = (
  previewCache: ReadonlySignal<PreviewCache | undefined>
) => [
  contribute(layoutAreaLibraryFacet, () => ({
    [id]: {
      hide: () => false,
      Component: (props) =>
        createElement(
          Suspense,
          { fallback: null },
          createElement(Pane, { ...props, previewCache })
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
          label: 'Assembly Explorer',
          type: LayoutType.Simple,
          areaType: id,
          icon: 'patternLinear3d',
        },
        placement: {
          targetPaneId: DefaultLayoutToolbarID.Left,
          afterId: DefaultLayoutPaneID.Files,
        },
      }) satisfies LayoutContribution
  ),
]
