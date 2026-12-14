import { computed, signal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { DisabledControlTooltip } from '@src/components/DisabledControlTooltip'
import { ActionButton } from '@src/components/ActionButton'
import { EXPORT_MODEL_LABEL } from '@src/lib/constants'
import { isDesktop } from '@src/lib/isDesktop'
import type { Command } from '@src/lib/commandTypes'
import {
  editorsService,
  type EditorViewInstance,
} from '@src/lib/editors/registry/contract'
import type { ModelingBehaviorHost } from '@src/lib/kcl/modeling/behavior'
import {
  modelExportActions,
  modelExportActionMetadata,
  type ModelExportAction,
} from '@src/lib/kcl/modeling/modelExportActions'
import { getRelativePathIfContained } from '@src/lib/paths'
import {
  type ProjectMenuItem,
  type ProjectMenuItemProps,
  projectMenuItemsFacet,
} from '@src/lib/projectSession/next/projectMenu'
import { observeService } from '@src/registry/inputs'
import {
  commandSystemService,
  MODE_MODELING_COMMAND_SCOPE,
  contextualCommandsService,
  commandKey,
  commandsFacet,
} from '@src/registry/contracts/commands'
import { observations as settings } from '@src/registry/contracts/settings'
import { contribute, factory } from 'plankton'
import { useState } from 'react'

/** Export and Make resolve the chosen or focused view when the command is selected. */
export const modelingViewActions = factory({
  key: 'kcl-modeling-view-actions',
  dependencies: {
    settings,
    contextual: observeService(contextualCommandsService),
    editors: observeService(editorsService),
    commands: observeService(commandSystemService),
  },
  create: ({ settings, contextual, editors, commands }) => {
    const mounted = signal(new Map<EditorViewInstance, ModelingBehaviorHost>())
    function modelTarget(view: EditorViewInstance) {
      return mounted.value.get(view)?.presentation.value?.modelExportActions
    }
    function focusedTarget() {
      const view = contextual.current.value?.active.value?.view
      return view && editors.current.value?.viewsForProject().includes(view)
        ? modelTarget(view)
        : undefined
    }
    const hasFocusedTarget = computed(() => !!focusedTarget())
    const canShowMake = () =>
      isDesktop() &&
      !!settings.settingsService.current.value?.current.value.app.machineApi
        .currentSignal.value
    const commandItems = modelExportActions.map((action) => {
      const command: Command = {
        ...modelExportActionMetadata[action],
        name: action,
        groupId: 'modeling',
        scopes: [MODE_MODELING_COMMAND_SCOPE],
        forceCommandBar: true,
        needsReview: true,
        get disabled() {
          const target = focusedTarget()
          return !target || !!target.disabledReason(action)
        },
        prepare: () => focusedTarget()?.prepare(action),
        onSubmit: () => {},
      }
      // The legacy file route registers these same command names.
      return contribute(
        commandsFacet,
        () =>
          hasFocusedTarget.value && (action !== 'Make' || canShowMake())
            ? command
            : undefined,
        { key: commandKey(command) }
      )
    })
    function MenuItem(
      props: ProjectMenuItemProps & { action: ModelExportAction }
    ) {
      useSignals()
      const available = (
        editors.current.value?.viewsForProject(props.session) ?? []
      ).filter((view) => mounted.value.has(view))
      function disabledReason(view: EditorViewInstance) {
        const target = modelTarget(view)
        if (!target) return 'Wait for the Modeling view to finish loading.'
        return target.disabledReason(props.action)
      }
      return (
        <ModelExportActionMenuItem
          {...props}
          views={available}
          disabledReason={disabledReason}
          run={(view) => {
            const system = commands.current.value
            if (!system || disabledReason(view)) return
            const command = modelTarget(view)?.prepare(props.action)
            if (!command) return
            system.send({ type: 'Open' })
            system.send({ type: 'Select command', data: { command } })
            props.close()
          }}
        />
      )
    }
    return {
      exports: {
        attach(view: EditorViewInstance, behavior: ModelingBehaviorHost) {
          mounted.value = new Map(mounted.peek()).set(view, behavior)
          return () => {
            if (mounted.peek().get(view) !== behavior) return
            const remaining = new Map(mounted.peek())
            remaining.delete(view)
            mounted.value = remaining
          }
        },
      },
      items: [
        ...commandItems,
        contribute(
          projectMenuItemsFacet,
          (): ProjectMenuItem => ({
            id: 'kcl.export',
            group: 'files',
            order: 20,
            Component: (props) => <MenuItem {...props} action="Export" />,
          })
        ),
        contribute(
          projectMenuItemsFacet,
          (): ProjectMenuItem => ({
            id: 'kcl.make',
            group: 'files',
            order: 40,
            isVisible: canShowMake,
            Component: (props) => <MenuItem {...props} action="Make" />,
          })
        ),
      ],
    }
  },
})

export function ModelExportActionMenuItem({
  action,
  session,
  className,
  views,
  run,
  disabledReason,
}: Pick<ProjectMenuItemProps, 'session' | 'className'> & {
  action: ModelExportAction
  views: readonly EditorViewInstance[]
  run: (view: EditorViewInstance) => void
  disabledReason: (view: EditorViewInstance) => string | undefined
}) {
  useSignals()
  const [chosen, choose] = useState<EditorViewInstance>()
  const target = chosen
    ? views.find((view) => view === chosen)
    : views.length === 1
      ? views[0]
      : undefined
  function unavailableReason() {
    if (session.signal.aborted) return 'This project has closed.'
    if (!views.length) return 'Open a Modeling view in this project.'
    if (!target)
      return chosen
        ? 'The selected view closed. Choose another Modeling view.'
        : 'Choose a Modeling view above.'
    return disabledReason(target)
  }
  const reason = unavailableReason()
  const label = action === 'Export' ? EXPORT_MODEL_LABEL : 'Make current part'
  return (
    <li className="contents">
      {(views.length > 1 || (chosen && !views.includes(chosen))) && (
        <label className="px-2 text-sm">
          {action === 'Export' ? 'Export from' : 'Make from'}
          <select
            aria-label={`${action} Modeling view`}
            value={target ? String(views.indexOf(target)) : ''}
            onChange={(event) => choose(views[Number(event.target.value)])}
          >
            <option value="" disabled>
              Choose a Modeling view
            </option>
            {views.map((view, index) => {
              const path = view.editor.src.value
              return (
                <option key={index} value={index}>
                  {path
                    ? (getRelativePathIfContained(
                        session.project.value.contents.path,
                        path
                      ) ?? path)
                    : 'Untitled'}{' '}
                  (view {index + 1})
                </option>
              )
            })}
          </select>
        </label>
      )}
      <DisabledControlTooltip
        reason={reason}
        label={label}
        contentClassName="max-w-44 whitespace-normal"
        stopClickPropagation
      >
        <ActionButton
          Element="button"
          className={className}
          disabled={!!reason}
          onClick={() => {
            if (target && !reason) run(target)
          }}
        >
          {label}
        </ActionButton>
      </DisabledControlTooltip>
    </li>
  )
}
