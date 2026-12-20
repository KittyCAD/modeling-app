import { createElement, lazy, type ReactNode } from 'react'
import { contribute } from 'plankton'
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
const welcomeId = 'home.welcome'
const librariesId = 'home.libraries'

/** Home supplies the full route content. In project layouts these same Areas offer links back to Home. */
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
    mnemonic: 'w',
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
    mnemonic: 'h',
    icon: 'folder',
    Component: ({ children: libraries }) =>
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

export default homeAreas.map((area) =>
  contribute(workspaceAreasFacet, () => area)
)
