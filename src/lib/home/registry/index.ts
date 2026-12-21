import { createElement, lazy, type ReactNode } from 'react'
import { contribute } from 'plankton'
import {
  workspaceAreasFacet,
  type AreaContribution,
} from '@src/lib/workspaces/registry/contract'

const WelcomeLink = lazy(async () => ({
  default: (await import('@src/lib/home/GlobalContent')).WelcomeLink,
}))
const LibrariesArea = lazy(async () => ({
  default: (await import('@src/lib/home/LibrariesArea')).LibrariesArea,
}))
const welcomeId = 'home.welcome'
const librariesId = 'home.libraries'

/** Home supplies the full route content. Docked Areas supply their own content. */
export function homeAreaContent(welcome: ReactNode, libraries: ReactNode) {
  return new Map([
    [welcomeId, welcome],
    [librariesId, libraries],
  ])
}

const homeAreas: AreaContribution[] = [
  {
    id: welcomeId,
    scope: 'global',
    label: 'Welcome',
    icon: 'person',
    Component: ({ children: welcome }) =>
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
    id: librariesId,
    scope: 'global',
    label: 'Libraries',
    icon: 'folder',
    Component: LibrariesArea,
  },
]

export default homeAreas.map((area) =>
  contribute(workspaceAreasFacet, () => area)
)
