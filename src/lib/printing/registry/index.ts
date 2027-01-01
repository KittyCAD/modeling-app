import { computed } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import {
  type AppHeaderItemProps,
  appHeaderEndItemsFacet,
} from '@src/lib/appHeader/registry/contract'
import { editorsService } from '@src/lib/editors/registry/contract'
import { isDesktop } from '@src/lib/isDesktop'
import { modelingViewContextsService } from '@src/lib/kcl/registry/contract'
import { modelingPaneTarget } from '@src/lib/kcl/registry/modelingPaneTarget'
import { PrintButton } from '@src/lib/printing/PrintButton'
import { printSelection, viewSource } from '@src/lib/printing/source'
import type { WorkspaceCandidate } from '@src/lib/workspaces/matching'
import { area } from '@src/lib/workspaces/presets'
import {
  type AreaContribution,
  type ProjectAreaProps,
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
import { observeService } from '@src/registry/inputs'
import { contribute, factory } from 'plankton'
import { createElement, lazy, useEffect, useMemo, useState } from 'react'
import toast from 'react-hot-toast'

const title = '3D Printing'
const description =
  'Choose Print in a project to slice a solid locally in your browser with OrcaSlicer and Bambu printer profiles.'

function workspaces(): WorkspaceCandidate[] {
  const plate = area('printing', 'project')
  return [
    {
      priority: -1,
      workspace: {
        id: 'printing',
        label: title,
        defaultScope: 'global',
        defaultVersion: 1,
        layout: plate,
      },
    },
    {
      priority: -1,
      workspace: {
        id: 'printing-project',
        globalId: 'printing',
        label: title,
        defaultScope: 'project',
        defaultVersion: 1,
        layout: {
          kind: 'split',
          id: 'printing-layout',
          direction: 'horizontal',
          sizes: [32, 68],
          children: [area('modeling-scene', 'file', 'kcl.modeling'), plate],
        },
      },
    },
  ]
}

function browserPrinting() {
  const PrintingArea = lazy(() => import('@src/lib/printing/PrintingArea'))
  const printing = factory({
    dependencies: {
      pane: modelingPaneTarget,
      contexts: observeService(modelingViewContextsService),
      editors: observeService(editorsService),
      tabs: observeService(workspaceTabsService),
    },
    create({ pane, contexts, editors, tabs }) {
      let pending: ReturnType<typeof printSelection>
      function ProjectPrinting({ opening, active }: ProjectAreaProps) {
        useSignals()
        const [initial] = useState(() => pending)
        useEffect(() => {
          if (pending === initial) pending = undefined
        }, [initial])
        const editor = active?.editor
        const source = useMemo(
          () =>
            computed(() => {
              const available =
                editors.current.value?.areaGroupsForProject(opening) ?? []
              const views = pane
                .modelingViews()
                .filter(
                  (group) =>
                    available.includes(group) &&
                    (!editor || group.editor === editor)
                )
              const target = pane.preferred(views)
              const current = () =>
                target && contexts.current.value?.value.get(target)
              const context = current()
              if (!target || !context) return undefined
              return viewSource(
                context,
                () =>
                  !opening.signal.aborted &&
                  current() === context &&
                  editors.current.value?.openingFor(target.editor) === opening,
                initial
              )
            }),
          [opening, editor, initial]
        ).value
        return createElement(PrintingArea, { source, project: true })
      }
      const contribution: AreaContribution = {
        id: 'printing',
        scope: 'project',
        label: title,
        icon: 'printer3d',
        Component: ProjectPrinting,
        Unbound: PrintingArea,
      }
      function print() {
        const selection = tabs.current.value?.selection
        const destination = selection?.value?.options.find(
          (option) =>
            option.id === 'printing-project' || option.id === 'printing'
        )
        if (!selection || !destination) {
          toast.error('Open a Design or Home workspace to use 3D Printing.')
          return
        }
        const target = pane.preferred(pane.modelingViews())
        const view = target && contexts.current.value?.value.get(target)
        pending = printSelection(view)
        void switchWorkspace(selection, destination.id, {
          areaId: contribution.id,
        }).catch(() => {
          pending = undefined
          toast.error('Unable to open 3D Printing. Try again.')
        })
      }
      function HeaderButton(props: AppHeaderItemProps) {
        useSignals()
        const workspace = tabs.current.value?.selection.value?.workspace
        if (
          workspace?.id === 'printing' ||
          workspace?.id === 'printing-project'
        )
          return null
        return createElement(PrintButton, { ...props, open: print })
      }
      return {
        items: [
          contribute(workspaceAreasFacet, () => contribution),
          contribute(workspaceDefinitionsFacet, workspaces),
          contribute(appHeaderEndItemsFacet, () => ({
            id: 'printing.open',
            order: 90,
            Component: HeaderButton,
          })),
          provideCommand({
            id: 'zds.printing.setup',
            name: 'Print',
            displayName: 'Print',
            description,
            icon: 'printer3d',
            groupId: 'modeling',
            scopes: [MODE_MODELING_COMMAND_SCOPE, HOME_COMMAND_SCOPE],
            needsReview: false,
            forceCommandBar: true,
            onSubmit: print,
          }),
        ],
      }
    },
  })
  return createZdsPlugin({
    id: 'printing',
    title,
    description,
    defaultSetting: 'core',
    items: [printing],
    activationSetting: {
      category: 'plugins',
      settingName: 'printing',
      title,
      description,
      hideOnLevel: 'project',
      userToml: { sectionKey: 'plugins', tomlKey: 'printing' },
    },
  })
}

export const order = -1
export default import.meta.env.VERCEL_ENV === 'preview' && !isDesktop()
  ? browserPrinting()
  : []
