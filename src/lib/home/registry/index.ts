import { createElement, lazy } from 'react'
import { contribute } from 'plankton'
import { withProjectShellFeature } from '@src/lib/projectSession/next/feature'
import {
  workspaceAreasFacet,
  type AreaContribution,
} from '@src/lib/workspaces/registry/contract'

const WelcomeLink = lazy(async () => ({
  default: (await import('@src/lib/home/GlobalContent')).WelcomeLink,
}))
const LibraryLinks = lazy(async () => ({
  default: (await import('@src/lib/home/GlobalContent')).LibraryLinks,
}))
const homeAreas: AreaContribution[] = [
  {
    id: 'home.welcome',
    scope: 'global',
    label: 'Welcome',
    icon: 'person',
    Component: ({ welcome }) =>
      welcome == null
        ? createElement(WelcomeLink)
        : createElement(
            'div',
            {
              className: 'h-full overflow-auto p-4 lg:p-6',
            },
            welcome
          ),
  },
  {
    id: 'home.libraries',
    scope: 'global',
    label: 'Libraries',
    icon: 'folder',
    Component: ({ libraries }) =>
      libraries == null
        ? createElement(LibraryLinks)
        : createElement(
            'div',
            {
              className:
                'grid h-full grid-rows-[auto_minmax(0,1fr)] gap-4 p-4 lg:p-6',
            },
            libraries
          ),
  },
]

export default withProjectShellFeature(
  homeAreas.map((area) => contribute(workspaceAreasFacet, () => area)),
  'home.areas'
)
