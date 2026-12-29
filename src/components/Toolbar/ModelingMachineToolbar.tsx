import {
  ToolbarView,
  type ToolbarExpansion,
  type ToolbarViewEntry,
  type ToolbarViewItem,
} from '@src/components/Toolbar/ToolbarView'
import { CustomIcon } from '@src/components/CustomIcon'
import type { useAppState } from '@src/AppState'
import { type ToolbarInputs } from '@src/lib/toolbar'
import type { useNetworkContext } from '@src/hooks/useNetworkContext'
import { NetworkHealthState } from '@src/hooks/useNetworkStatus'
import { getUnrenderedChangesDisabledReason } from '@src/lib/automaticRendering'
import { EngineConnectionStateType } from '@src/lib/engineConnection/utils'
import type {
  ToolbarDropdown,
  ToolbarItem,
  ToolbarItemCallbackProps,
  ToolbarItemResolved,
  ToolbarItemResolvedDropdown,
  ToolbarConfig,
} from '@src/lib/toolbar'
import {
  getToolbarItemDescription,
  isToolbarItemResolvedDropdown,
  toolbarModeNameToKeymapScope,
} from '@src/lib/toolbar'
import type { ToolbarToast } from '@src/lib/toolbarToast'
import type { Command } from '@src/lib/commandTypes'
import { commandKey } from '@src/lib/commandUtils'
import {
  canSubmitSelectionArg,
  getSelectionCountByType,
} from '@src/lib/selections'
import { coerceSelectionsForBodyOnlySelectionTypes } from '@src/lang/std/selectionCoercion'
import { reportRejection } from '@src/lib/trap'
import { type Platform } from '@src/lib/utils'
import {
  findKeymapItemForCommand,
  keymapKeystrokesDisplay,
  type KeymapTree,
  type KeymapScope,
} from '@src/registry/contracts/keymap'
import { memo, useMemo } from 'react'

export type ModelingMachineToolbarProps = ToolbarInputs & {
  isExecuting: boolean
  readOnly?: boolean
  disableModelingForUnrenderedChanges: boolean
} & Pick<
    ReturnType<typeof useNetworkContext>,
    'overallState' | 'immediateState'
  > &
  Pick<
    ReturnType<typeof useAppState>,
    'isStreamReady' | 'isStreamAcceptingInput'
  >

export interface ModelingMachineToolbarHost {
  previewToolbar?: ToolbarExpansion & {
    openCommand: (id: string) => void
    selection: Parameters<typeof getSelectionCountByType>[1]
    ast: Parameters<typeof getSelectionCountByType>[0]
    artifactGraph: NonNullable<Parameters<typeof getSelectionCountByType>[2]>
  }
  toolbarConfig: ToolbarConfig
  registeredCommands: readonly Command[]
  activeDialogCommandKey: string | undefined
  keymapTree: KeymapTree
  keymapScopes: readonly KeymapScope[]
  platform: Platform
  /** The host chooses the execution target and resolves its current keybinding. */
  execute:
    | {
        run: () => Promise<unknown>
        keystrokes: readonly string[] | undefined
      }
    | undefined
  toasts: readonly ToolbarToast[]
}

export function ModelingMachineToolbar(
  props: ModelingMachineToolbarProps & { host: ModelingMachineToolbarHost }
) {
  const { host } = props
  const {
    toolbarConfig,
    registeredCommands,
    activeDialogCommandKey,
    keymapTree,
    keymapScopes,
    platform,
  } = host
  const disableAllButtons =
    (props.overallState !== NetworkHealthState.Ok &&
      props.overallState !== NetworkHealthState.Weak) ||
    props.isExecuting ||
    props.readOnly ||
    props.disableModelingForUnrenderedChanges ||
    props.immediateState.type !==
      EngineConnectionStateType.ConnectionEstablished ||
    !props.isStreamReady ||
    !props.isStreamAcceptingInput

  const toolbarConfigurationName = props.mode
  const unrenderedExecuteHotkeyLabel = keymapKeystrokesDisplay(
    host.execute?.keystrokes,
    platform
  )
  const { transitioning: disableSketchToolbar, symmetricToolPrompt } = props
  const configCallbackProps: ToolbarItemCallbackProps = useMemo(
    () => ({
      actions: props.actions,
      sketch: props.sketch,
      isActive: false, // Default value - individual items will override this
      keepSelection: false,
    }),
    [props.actions, props.sketch]
  )

  /**
   * Resolve all the callbacks and values for the current mode,
   * so we don't need to worry about the other modes
   */
  const currentModeItems: (
    | ToolbarItemResolved
    | ToolbarItemResolvedDropdown
    | 'break'
  )[] = useMemo(() => {
    return toolbarConfig[toolbarConfigurationName].items.map(
      (maybeIconConfig) => {
        if (maybeIconConfig === 'break') {
          return 'break'
        } else if (isToolbarDropdown(maybeIconConfig)) {
          return {
            id: maybeIconConfig.id,
            display: maybeIconConfig.display,
            visibleItemCount: maybeIconConfig.visibleItemCount,
            defaultVisibleItemIds: maybeIconConfig.defaultVisibleItemIds,
            array: maybeIconConfig.array.map((item) => resolveItemConfig(item)),
          }
        } else {
          return resolveItemConfig(maybeIconConfig)
        }
      }
    )

    function resolveItemConfig(
      maybeIconConfig: ToolbarItem
    ): ToolbarItemResolved {
      const isConfiguredAvailable = ['available', 'experimental'].includes(
        maybeIconConfig.status
      )

      // Calculate the isActive state for this specific item
      const itemIsActive =
        (maybeIconConfig.sketchSolveToolName !== undefined &&
          maybeIconConfig.sketchSolveToolName === props.activeTool) ||
        (activeDialogCommandKey !== undefined &&
          maybeIconConfig.command === activeDialogCommandKey)

      // Create item-specific callback props with the correct isActive value
      const itemCallbackProps = {
        ...configCallbackProps,
        isActive: itemIsActive,
      }
      const isDisabled =
        disableAllButtons ||
        disableSketchToolbar ||
        !isConfiguredAvailable ||
        maybeIconConfig.disabled?.(itemCallbackProps) === true

      const title =
        typeof maybeIconConfig.title === 'string'
          ? maybeIconConfig.title
          : maybeIconConfig.title(itemCallbackProps)
      const tooltipTitle =
        maybeIconConfig.tooltipTitle === undefined
          ? undefined
          : typeof maybeIconConfig.tooltipTitle === 'string'
            ? maybeIconConfig.tooltipTitle
            : maybeIconConfig.tooltipTitle(itemCallbackProps)
      const iconColor =
        typeof maybeIconConfig.iconColor === 'function'
          ? maybeIconConfig.iconColor(itemCallbackProps)
          : maybeIconConfig.iconColor

      return {
        ...maybeIconConfig,
        title,
        tooltipTitle,
        iconColor,
        description: getToolbarItemDescription(
          maybeIconConfig,
          registeredCommands
        ),
        links: maybeIconConfig.links || [],
        isActive: itemIsActive,
        hotkey: getToolbarItemHotkey(maybeIconConfig.command),
        disabled: isDisabled,
        disabledReason:
          props.disableModelingForUnrenderedChanges && isDisabled
            ? getUnrenderedChangesDisabledReason()
            : typeof maybeIconConfig.disabledReason === 'function'
              ? maybeIconConfig.disabledReason(itemCallbackProps)
              : maybeIconConfig.disabledReason,
        status: maybeIconConfig.status,
        // Store the item-specific callback props for use in onClick handlers
        callbackProps: itemCallbackProps,
      }
    }
    function getToolbarItemHotkey(command: string | undefined) {
      if (!command) {
        return undefined
      }

      const item = findKeymapItemForCommand(
        keymapTree,
        command,
        [toolbarModeNameToKeymapScope[toolbarConfigurationName]],
        keymapScopes
      )
      return item?.keystrokes.length ? [...item.keystrokes] : undefined
    }
  }, [
    toolbarConfigurationName,
    toolbarConfig,
    disableAllButtons,
    disableSketchToolbar,
    configCallbackProps,
    props.activeTool,
    props.disableModelingForUnrenderedChanges,
    keymapTree,
    keymapScopes,
    registeredCommands,
    activeDialogCommandKey,
  ])

  const expansion = host.previewToolbar
  // Sketch tools send events to the active sketch, not modeling commands.
  const previewToolbar =
    toolbarConfigurationName === 'modeling' ? expansion : undefined
  const previewCommands =
    previewToolbar &&
    new Map(registeredCommands.map((command) => [commandKey(command), command]))
  const adaptItem = (item: ToolbarItemResolved): ToolbarViewItem => {
    const { callbackProps, onClick, disabledReason, ...presentation } = item
    const tool = {
      ...presentation,
      disabledReason,
      onClick: (event: Pick<MouseEvent, 'metaKey' | 'ctrlKey'>) =>
        onClick({
          ...callbackProps,
          keepSelection: event.metaKey || event.ctrlKey,
        }),
    }
    const id = item.command
    if (!previewToolbar || !id || item.id === 'sketch') return tool
    const command = previewCommands?.get(id)
    const available = command?.groupId === 'modeling'
    return {
      ...tool,
      disabled: item.disabled || !available || command.disabled,
      disabledReason: available
        ? tool.disabledReason
        : 'Use the Modeling Workspace to run this tool.',
      onClick: () => previewToolbar.openCommand(id),
    }
  }
  const flatTools = () =>
    currentModeItems.flatMap((item) =>
      item === 'break'
        ? []
        : isToolbarItemResolvedDropdown(item)
          ? item.array
          : [item]
    )
  const compact: (ToolbarViewItem | 'break')[] = []
  if (previewToolbar) {
    const contextualTools: ToolbarViewItem[] = []
    const selection = previewToolbar.selection
    const selectionCounts = getSelectionCountByType(
      previewToolbar.ast,
      selection,
      previewToolbar.artifactGraph
    )
    for (const item of flatTools()) {
      if (item.id === 'sketch') {
        compact.push(adaptItem(item), 'break')
        continue
      }
      const id = item.command
      const command = id ? previewCommands?.get(id) : undefined
      if (command?.groupId !== 'modeling') continue
      const tool = adaptItem(item)
      const argument =
        selectionCounts !== 'none' &&
        !tool.disabled &&
        contextualTools.length < 3 &&
        Object.values(command.args ?? {}).find(
          (arg) => arg.inputType === 'selection'
        )
      if (argument) {
        const coerced = coerceSelectionsForBodyOnlySelectionTypes(
          selection,
          argument.selectionTypes,
          previewToolbar.artifactGraph
        )
        const counts = coerced
          ? getSelectionCountByType(
              previewToolbar.ast,
              coerced,
              previewToolbar.artifactGraph
            )
          : selectionCounts
        if (canSubmitSelectionArg(counts, argument, coerced ?? selection)) {
          contextualTools.push(tool)
        }
      }
    }
    compact.push(...contextualTools)
  } else if (expansion && toolbarConfigurationName === 'sketchSolve') {
    const shortcuts = [
      'sketch-exit',
      'line',
      'corner-rectangle',
      'circle-center',
    ]
    const tools = flatTools()
    for (const id of shortcuts) {
      const tool = tools.find((item) => item.id === id)
      if (tool) compact.push(adaptItem(tool))
      if (id === 'sketch-exit') compact.push('break')
    }
    for (const tool of tools) {
      if (tool.isActive && !shortcuts.includes(tool.id))
        compact.push(adaptItem(tool))
    }
  }
  let items: ToolbarViewEntry[] = []
  if (!expansion || expansion.expanded) {
    items = currentModeItems.map((item) =>
      item === 'break'
        ? item
        : isToolbarItemResolvedDropdown(item)
          ? { ...item, array: item.array.map(adaptItem) }
          : adaptItem(item)
    )
  }
  return (
    <ToolbarView
      items={items}
      expansion={expansion && { ...expansion, compact }}
      mode={toolbarConfigurationName}
      platform={platform}
      disabled={disableSketchToolbar}
      disableAllButtons={disableAllButtons}
    >
      <ToolbarToasts toasts={host.toasts} />
      {props.disableModelingForUnrenderedChanges && (
        <div className="mt-2 py-1 px-2 bg-2 text-2 border border-chalkboard-20 dark:border-chalkboard-80 rounded shadow-lg flex items-center gap-2">
          <p className="text-xs m-0">{getUnrenderedChangesDisabledReason()}</p>
          <button
            type="button"
            className="flex gap-1 items-center py-0 pl-0.5 pr-1 m-0 flex-none text-primary dark:text-primary border border-solid border-primary bg-primary/10 dark:bg-primary/20 hover:bg-primary/20 dark:hover:bg-primary/30 hover:border-primary active:border-primary disabled:cursor-wait disabled:opacity-70"
            disabled={props.isExecuting || !host.execute}
            onClick={() => {
              host.execute?.run().catch(reportRejection)
            }}
          >
            <CustomIcon name="play" className="w-5 h-5" />
            <span>Execute</span>
            {unrenderedExecuteHotkeyLabel && (
              <kbd className="hotkey text-xs">
                {unrenderedExecuteHotkeyLabel}
              </kbd>
            )}
          </button>
        </div>
      )}
      {props.mode === 'onlyCancel' && (
        <div className="mt-2 py-1 px-2 bg-chalkboard-10 dark:bg-chalkboard-90 border border-chalkboard-20 dark:border-chalkboard-80 rounded shadow-lg">
          <p className="text-xs">Select a plane or face to start sketching.</p>
        </div>
      )}
      {symmetricToolPrompt && (
        <div className="mt-2 py-1 px-2 bg-chalkboard-10 dark:bg-chalkboard-90 border border-chalkboard-20 dark:border-chalkboard-80 rounded shadow-lg">
          <p className="text-xs">{symmetricToolPrompt}</p>
        </div>
      )}
    </ToolbarView>
  )
}

const ToolbarToasts = memo(function ToolbarToasts({
  toasts,
}: {
  toasts: readonly ToolbarToast[]
}) {
  if (toasts.length === 0) {
    return null
  }

  return (
    <>
      {toasts.map((toast) => (
        <div
          key={toast.id}
          role="status"
          aria-live="polite"
          className="mt-2 w-max max-w-[calc(100vw-2rem)] whitespace-nowrap rounded-sm border border-chalkboard-20/50 bg-chalkboard-10 px-4 py-2 text-sm leading-5 text-chalkboard-110 shadow-lg dark:border-chalkboard-80/50 dark:bg-chalkboard-90 dark:text-chalkboard-10"
        >
          {toast.message}
        </div>
      ))}
    </>
  )
})

function isToolbarDropdown(
  item: ToolbarItem | ToolbarDropdown
): item is ToolbarDropdown {
  return 'array' in item
}
