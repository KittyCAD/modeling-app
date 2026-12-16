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
const LibraryLinks = lazy(async () => ({
  default: (await import('@src/lib/home/GlobalContent')).LibraryLinks,
}))
const widgets = [
  {
    id: 'home.design',
    scope: 'global',
    label: 'Design',
    icon: 'folder',
    Component: lazy(async () => ({
      default: (await import('@src/lib/home/Widgets')).DesignWidget,
    })),
  },
  {
    id: 'home.manufacture',
    scope: 'global',
    label: 'Manufacture',
    icon: 'clipboardCheckmark',
    Component: lazy(async () => ({
      default: (await import('@src/lib/home/Widgets')).ManufactureWidget,
    })),
  },
  {
    id: 'home.extend',
    scope: 'global',
    label: 'Extend',
    icon: 'code',
    Component: lazy(async () => ({
      default: (await import('@src/lib/home/Widgets')).ExtendWidget,
    })),
  },
  {
    id: 'home.interface',
    scope: 'global',
    label: 'Interface',
    icon: 'layout',
    Component: lazy(async () => ({
      default: (await import('@src/lib/home/Widgets')).InterfaceWidget,
    })),
  },
] satisfies AreaContribution[]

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
  ...widgets,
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
              {
                kind: 'split',
                id: 'widgets',
                direction: 'horizontal',
                sizes: widgets.map(() => 1),
                children: widgets.map(({ id }) => area(id, 'global')),
              },
            ],
          },
        },
      })
    ),
  ],
  'home.areas'
)
