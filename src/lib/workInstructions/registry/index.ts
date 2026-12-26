import { computed } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { CustomIcon } from '@src/components/CustomIcon'
import {
  type AppHeaderItemProps,
  appHeaderEndItemsFacet,
} from '@src/lib/appHeader/registry/contract'
import { editorsService } from '@src/lib/editors/registry/contract'
import { modelingViewContextsService } from '@src/lib/kcl/registry/contract'
import { modelingPaneTarget } from '@src/lib/kcl/registry/modelingPaneTarget'
import { solidSource } from '@src/lib/kcl/scene/solidMeshes'
import type { Plan } from '@src/lib/workInstructions/sequence'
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
import { createElement, lazy, useMemo } from 'react'
import toast from 'react-hot-toast'

const id = 'workInstructions'
const title = 'Work instructions'
const description =
  'Plan assembly steps from visible solids, review them in 3D and export an illustrated operator guide.'
const destination = `${id}-project`

function workspaces(): WorkspaceCandidate[] {
  const tool = area(id, 'project')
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
        defaultVersion: 2,
        layout: {
          kind: 'split',
          id: `${id}-layout`,
          direction: 'horizontal',
          sizes: [24, 76],
          children: [
            {
              kind: 'split',
              id: 'instructions-design',
              direction: 'vertical',
              sizes: [58, 32, 10],
              children: [
                area('modeling-scene', 'file', 'kcl.modeling'),
                area('feature-tree', 'file', 'kcl.feature-tree'),
                area('files', 'project', 'files', true),
              ],
            },
            tool,
          ],
        },
      },
    },
  ]
}
function install() {
  const Tool = lazy(() => import('@src/lib/workInstructions/Area'))
  const feature = factory({
    dependencies: {
      pane: modelingPaneTarget,
      contexts: observeService(modelingViewContextsService),
      editors: observeService(editorsService),
      tabs: observeService(workspaceTabsService),
    },
    create({ pane, contexts, editors, tabs }) {
      const plans = new WeakMap<
        ProjectAreaProps['opening'],
        Map<string, Plan>
      >()
      function trackScene(
        opening: ProjectAreaProps['opening'],
        editor: NonNullable<ProjectAreaProps['active']>['editor'] | undefined
      ) {
        return computed(() => {
          const available =
            editors.current.value?.areaGroupsForProject(opening) ?? []
          const target = pane.preferred(
            pane
              .modelingViews()
              .filter(
                (g) => available.includes(g) && (!editor || g.editor === editor)
              )
          )
          if (!target) {
            return
          }
          const current = () => contexts.current.value?.value.get(target)
          const view = current()
          if (!view) {
            return
          }
          return solidSource(
            view,
            () =>
              !opening.signal.aborted &&
              current() === view &&
              editors.current.value?.openingFor(target.editor) === opening
          )
        })
      }
      function ProjectTool({ opening, active }: ProjectAreaProps) {
        useSignals()
        const drafts = useMemo(() => {
          const existing = plans.get(opening)
          if (existing) {
            return existing
          }
          const next = new Map<string, Plan>()
          plans.set(opening, next)
          return next
        }, [opening])
        const editor = active?.editor
        const source = useMemo(
          () => trackScene(opening, editor),
          [editor, opening]
        ).value
        return createElement(Tool, { source, opening, drafts })
      }
      const item: AreaContribution = {
        id,
        label: title,
        scope: 'project',
        icon: 'clipboardCheckmark',
        Component: ProjectTool,
        Unbound: Tool,
      }
      function open() {
        const selection = tabs.current.value?.selection
        const next = selection?.value?.options.find(
          (opt) => opt.id === destination || opt.id === id
        )
        if (!selection || !next) {
          toast.error('Select a project or Home to use Work instructions.')
          return
        }
        void switchWorkspace(selection, next.id, { areaId: id }).catch(() =>
          toast.error('Unable to open Work instructions. Try again.')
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
            'data-testid': 'open-work-instructions',
            onClick: open,
          },
          createElement(CustomIcon, {
            name: 'clipboardCheckmark',
            className: 'h-4 w-4',
            'aria-hidden': true,
          }),
          createElement(
            'span',
            { className: 'hidden sm:inline' },
            'Instructions'
          )
        )
      }
      return {
        items: [
          contribute(workspaceAreasFacet, () => item),
          contribute(workspaceDefinitionsFacet, workspaces),
          contribute(appHeaderEndItemsFacet, () => ({
            id: `${id}.open`,
            order: 91,
            Component: Header,
          })),
          provideCommand({
            id: 'zds.instructions.open',
            name: title,
            displayName: title,
            description,
            icon: 'clipboardCheckmark',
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
      userToml: { sectionKey: 'plugins', tomlKey: 'work-instructions' },
    },
  })
}
export const order = -1
export default import.meta.env.VERCEL_ENV === 'preview' || import.meta.env.DEV
  ? install()
  : []
