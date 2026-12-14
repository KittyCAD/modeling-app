import { computed, effect, signal } from '@preact/signals-core'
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
    // Header menus move DOM focus outside the viewport. Keep the last Modeling
    // view for project-menu actions without keeping its keyboard shortcuts active.
    let lastActiveView: EditorViewInstance | undefined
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
    function MenuItem({
      action,
      session,
      className,
      close,
    }: ProjectMenuItemProps & { action: ModelExportAction }) {
      useSignals()
      const views = (
        editors.current.value?.viewsForProject(session) ?? []
      ).filter((view) => mounted.value.has(view))
      function reasonFor(view: EditorViewInstance) {
        if (session.signal.aborted) return 'This project has closed.'
        const target = modelTarget(view)
        if (!target) return 'This Modeling view is unavailable.'
        return target.disabledReason(action)
      }
      const reasons = views.map(reasonFor)
      function menuDisabledReason() {
        if (session.signal.aborted) return 'This project has closed.'
        if (!views.length) return 'Open a Modeling view in this project.'
        if (reasons.includes(undefined)) return
        return reasons.every((reason) => reason === reasons[0])
          ? reasons[0]
          : 'No Modeling view is ready for this action.'
      }
      const disabledReason = menuDisabledReason()
      const label =
        action === 'Export' ? EXPORT_MODEL_LABEL : 'Make current part'
      function open() {
        const system = commands.current.value
        if (!system || disabledReason) return
        const select = (command: Command) => {
          system.send({ type: 'Open' })
          system.send({ type: 'Select command', data: { command } })
        }
        function commandFor(view: EditorViewInstance) {
          if (!reasonFor(view)) return modelTarget(view)?.prepare(action)
        }
        const eligible = views.filter((view) => !reasonFor(view))
        const target =
          lastActiveView && eligible.includes(lastActiveView)
            ? lastActiveView
            : eligible.length === 1
              ? eligible[0]
              : undefined
        if (!eligible.length) return
        if (target) {
          const command = commandFor(target)
          if (!command) return
          select(command)
        } else {
          // Keep the view instances captured when the menu action was invoked.
          // A closed view must never redirect the command to its replacement.
          // The combobox serializes its value into form fields. Keep live
          // editor objects in this invocation and pass their indices to the UI.
          const chosenView = (value: unknown) =>
            typeof value === 'number' ? views[value] : undefined
          const options = () =>
            views.map((view, index) => {
              const path = view.editor.src.value
              const name = path
                ? (getRelativePathIfContained(
                    session.project.value.contents.path,
                    path
                  ) ?? path)
                : 'Untitled'
              const reason = reasonFor(view)
              return {
                name: `${name} (view ${index + 1})`,
                value: index,
                disabled: !!reason,
                description: reason,
              }
            })
          select({
            ...modelExportActionMetadata[action],
            name: action,
            groupId: 'modeling',
            scopes: [MODE_MODELING_COMMAND_SCOPE],
            forceCommandBar: true,
            needsReview: false,
            args: {
              view: {
                displayName: 'Modeling view',
                inputType: 'options',
                required: true,
                options,
                validation: async ({ data }) => {
                  const view = chosenView(data.view)
                  return view
                    ? (reasonFor(view) ?? true)
                    : 'Choose a Modeling view.'
                },
              },
            },
            onSubmit: (data) => {
              const view = chosenView(data?.view)
              const command = view && commandFor(view)
              if (command) select(command)
            },
          })
        }
        close()
      }
      return (
        <li className="contents">
          <DisabledControlTooltip
            reason={disabledReason}
            label={label}
            contentClassName="max-w-44 whitespace-normal"
            stopClickPropagation
          >
            <ActionButton
              Element="button"
              className={className}
              disabled={!!disabledReason}
              onClick={open}
            >
              {label}
            </ActionButton>
          </DisabledControlTooltip>
        </li>
      )
    }
    return {
      start: () =>
        effect(() => {
          const view = contextual.current.value?.active.value?.view
          if (view && mounted.value.has(view)) lastActiveView = view
        }),
      exports: {
        attach(view: EditorViewInstance, behavior: ModelingBehaviorHost) {
          mounted.value = new Map(mounted.peek()).set(view, behavior)
          return () => {
            if (mounted.peek().get(view) !== behavior) return
            const remaining = new Map(mounted.peek())
            remaining.delete(view)
            if (lastActiveView === view) lastActiveView = undefined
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
