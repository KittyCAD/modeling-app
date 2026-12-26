import { computed } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { CustomIcon } from '@src/components/CustomIcon'
import {
  type AppHeaderItemProps,
  appHeaderEndItemsFacet,
} from '@src/lib/appHeader/registry/contract'
import {
  historyViewFacet,
  versionHistorySourcesFacet,
} from '@src/lib/versionControl/registry/contract'
import { VersionHistory } from '@src/lib/versionControl/VersionHistory'
import type { WorkspaceCandidate } from '@src/lib/workspaces/matching'
import { area } from '@src/lib/workspaces/presets'
import {
  type AreaContribution,
  workspaceAreasFacet,
  workspaceDefinitionsFacet,
  workspaceTabsService,
} from '@src/lib/workspaces/registry/contract'
import { switchWorkspace } from '@src/lib/workspaces/workspaceSwitch'
import {
  HOME_COMMAND_SCOPE,
  MODE_MODELING_COMMAND_SCOPE,
  provideCommand,
} from '@src/registry/contracts/commands'
import { createZdsPlugin } from '@src/registry/createZdsPlugin'
import { observe, observeService } from '@src/registry/inputs'
import { contribute, factory } from 'plankton'
import { createElement, lazy, useMemo } from 'react'
import toast from 'react-hot-toast'

const areaId = 'versionControl.history'
const historyArea = factory({
  key: 'versionControl',
  dependencies: {
    providers: observe(versionHistorySourcesFacet),
    view: observe(historyViewFacet),
  },
  create: ({ providers, view }) => {
    function Library() {
      useSignals()
      const Explorer = view.value
      return Explorer
        ? createElement(Explorer, { providers: providers.value })
        : null
    }
    const area: AreaContribution = {
      id: areaId,
      get Unbound() {
        return view.value ? Library : undefined
      },
      label: 'Version history',
      scope: 'project',
      icon: 'floppyDiskArrow',
      Component: function VersionHistoryArea({ opening }) {
        useSignals()
        const contributions = providers.value
        const sources = useMemo(
          () =>
            computed(() =>
              contributions.flatMap((provider) => {
                const source = provider.bind(opening)
                return source ? [{ provider, source }] : []
              })
            ),
          [contributions, opening]
        )
        const Explorer = view.value
        if (Explorer) {
          return createElement(Explorer, {
            sources: sources.value,
            key: opening.project.value.contents.path,
          })
        }
        return createElement(VersionHistory, {
          sources: sources.value,
          key: opening.project.value.contents.path,
        })
      },
    }
    return { items: [contribute(workspaceAreasFacet, () => area)] }
  },
})
const id = 'versionHistory'
const title = 'Version history'
const description =
  'Compare saved versions of cloud projects, create named checkpoints and start editable copies.'
const destination = `${id}-project`

function workspaces(): WorkspaceCandidate[] {
  const tool = area(areaId, 'project')
  return [
    {
      priority: -1,
      workspace: {
        id,
        label: title,
        defaultScope: 'global',
        defaultVersion: 1,
        layout: tool,
      },
    },
    {
      priority: -1,
      workspace: {
        id: destination,
        globalId: id,
        label: title,
        defaultScope: 'project',
        defaultVersion: 1,
        layout: tool,
      },
    },
  ]
}

function install() {
  const Explorer = lazy(() => import('@src/lib/versionControl/Explorer'))
  const feature = factory({
    dependencies: {
      tabs: observeService(workspaceTabsService),
    },
    create({ tabs }) {
      function open() {
        const selection = tabs.current.value?.selection
        const next = selection?.value?.options.find(
          (opt) => opt.id === destination || opt.id === id
        )
        if (!selection || !next) {
          toast.error('Select a project or Home to use Version history.')
          return
        }
        void switchWorkspace(selection, next.id, { areaId }).catch(() =>
          toast.error('Unable to open Version history. Try again.')
        )
      }
      function Header({ className }: AppHeaderItemProps) {
        useSignals()
        const current = tabs.current.value?.selection.value
        if (
          !current?.options.some(
            (option) => option.id === destination || option.id === id
          ) ||
          current.workspace.id === id ||
          current.workspace.id === destination
        ) {
          return null
        }
        return createElement(
          'button',
          {
            type: 'button',
            className,
            title,
            'aria-label': title,
            'data-testid': 'open-version-history',
            onClick: open,
          },
          createElement(CustomIcon, {
            name: 'floppyDiskArrow',
            className: 'h-4 w-4',
            'aria-hidden': true,
          }),
          createElement('span', { className: 'hidden sm:inline' }, 'History')
        )
      }
      return {
        items: [
          contribute(historyViewFacet, () => Explorer),
          contribute(workspaceDefinitionsFacet, workspaces),
          contribute(appHeaderEndItemsFacet, () => ({
            id: `${id}.open`,
            order: 92,
            Component: Header,
          })),
          provideCommand({
            id: 'zds.history.open',
            name: title,
            displayName: title,
            description,
            icon: 'floppyDiskArrow',
            groupId: 'modeling',
            scopes: [MODE_MODELING_COMMAND_SCOPE, HOME_COMMAND_SCOPE],
            needsReview: false,
            forceCommandBar: true,
            onSubmit: open,
          }),
        ],
      }
    },
  })
  return createZdsPlugin({
    id,
    title,
    description,
    defaultSetting: 'core',
    items: [feature],
    activationSetting: {
      category: 'plugins',
      settingName: id,
      title,
      description,
      hideOnLevel: 'project',
      userToml: { sectionKey: 'plugins', tomlKey: 'version-history' },
    },
  })
}
export const order = -1
export default [
  historyArea,
  ...(import.meta.env.VERCEL_ENV === 'preview' || import.meta.env.DEV
    ? install()
    : []),
]
