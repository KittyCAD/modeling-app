import type { CustomIconName } from '@src/components/CustomIcon'
import type * as Browser from '@src/lib/home/Browser'
import { LibrariesArea } from '@src/lib/home/LibrariesArea'
import { createElement, lazy } from 'react'
import type { WorkspaceCandidate } from '@src/lib/workspaces/matching'
import { area } from '@src/lib/workspaces/presets'
import { contribute } from 'plankton'
import { withProjectShellFeature } from '@src/lib/projectSession/next/feature'
import {
  workspaceAreasFacet,
  workspaceDefinitionsFacet,
  type AreaContribution,
} from '@src/lib/workspaces/registry/contract'

const WelcomeLink = lazy(async () => ({
  default: (await import('@src/lib/home/GlobalContent')).WelcomeLink,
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
    label,
    icon,
    scope: 'global',
    Component: lazy(async () => ({
      default: (await import('@src/lib/home/Browser'))[view],
    })),
  }
}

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
    icon: 'library',
    Component: LibrariesArea,
  },
  // Keep the original area IDs for saved Manufacture layouts.
  starter('factory.files', 'files', 'Project Files', 'folder', 'EmptyFiles'),
  starter(
    'factory.viewer',
    'kcl.modeling',
    '3D Viewer',
    'model',
    'EmptyViewer'
  ),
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
  starter('home.analysis', 'analysis', 'Analysis', 'ruler', 'EmptyAnalysis'),
  starter(
    'home.manufacture',
    'factory.make',
    'Manufacture',
    'clipboardCheckmark',
    'EmptyManufacture'
  ),
  starter('home.ttc', 'ttc', 'Zookeeper', 'sparkles', 'EmptyChat'),
  {
    id: 'home.composer',
    scope: 'global',
    label: 'Zookeeper Home',
    icon: 'elephant',
    Component: lazy(async () => ({
      default: (await import('@src/lib/home/GlobalContent'))
        .ComposerPlaceholder,
    })),
  },
  {
    id: 'home.chat',
    scope: 'global',
    label: 'Zookeeper Chat',
    icon: 'elephant',
    Component: lazy(async () => ({
      default: (await import('@src/lib/home/ChatPreview')).ChatPreview,
    })),
  },
  {
    id: 'home.widgets',
    scope: 'global',
    label: 'Welcome Area',
    icon: 'layout',
    Component: lazy(async () => ({
      default: (await import('@src/lib/home/Widgets')).WelcomeArea,
    })),
  },
]

export default withProjectShellFeature(
  [
    ...homeAreas.map((item) => contribute(workspaceAreasFacet, () => item)),
    contribute(
      workspaceDefinitionsFacet,
      (): WorkspaceCandidate => ({
        priority: -1,
        workspace: {
          id: 'homebase',
          label: 'Homebase',
          defaultScope: 'global',
          defaultVersion: 1,
          layout: {
            kind: 'split',
            id: 'homebase',
            direction: 'vertical',
            sizes: [70, 30],
            children: [
              area('home.composer', 'global'),
              area('home.widgets', 'global'),
            ],
          },
        },
      })
    ),
  ],
  'home.areas'
)
