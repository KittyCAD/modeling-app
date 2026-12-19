import { isManufactureProject } from '@src/lib/manufacturing/registry/contract'
import type { CustomIconName } from '@src/components/CustomIcon'
import type * as Browser from '@src/lib/home/Browser'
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
// The picker hides these starters once a project or file supplies the live Area.
function starter(
  id: string,
  fallbackFor: string,
  label: string,
  icon: CustomIconName,
  view: keyof typeof Browser
): AreaContribution {
  return {
    id,
    fallbackFor,
    availableIn: (id) => id !== 'manufacture' && !isManufactureProject(id),
    label,
    icon,
    scope: 'global',
    Component: lazy(async () => ({
      default: (await import('@src/lib/home/Browser'))[view],
    })),
  }
}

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
    id: librariesId,
    scope: 'global',
    label: 'Libraries',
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
  starter('home.files', 'files', 'Project Files', 'folder', 'EmptyFiles'),
  starter('home.viewer', 'kcl.modeling', '3D Viewer', 'model', 'EmptyViewer'),
  starter(
    'home.feature-tree',
    'kcl.feature-tree',
    'Feature Tree',
    'model',
    'EmptyFeatures'
  ),
  starter(
    'home.named-views',
    'kcl.named-views',
    'Named Views',
    'namedView',
    'EmptyViews'
  ),
  starter('home.code', 'editors.code', 'Code', 'code', 'EmptyCode'),
]

export default homeAreas.map((item) =>
  contribute(workspaceAreasFacet, () => item)
)
