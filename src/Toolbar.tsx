import type { ToolbarInputs } from '@src/lib/toolbar'
import {
  ModelingMachineToolbar,
  type ModelingMachineToolbarProps as ToolbarProps,
} from '@src/components/Toolbar/ModelingMachineToolbar'
import { useSignals } from '@preact/signals-react/runtime'
import { useAppState } from '@src/AppState'
import { useNetworkContext } from '@src/hooks/useNetworkContext'
import usePlatform from '@src/hooks/usePlatform'
import { shouldDisableModelingForUnrenderedChanges } from '@src/lib/automaticRendering'
import { useApp } from '@src/lib/boot'
import { commandKey, isModelingDialogCommand } from '@src/lib/commandUtils'
import { useToolbarConfig } from '@src/hooks/useToolbarConfig'
import { toolbarToastsSignal } from '@src/lib/toolbarToast'
import {
  findKeymapItemForCommand,
  keymapScopesFacet,
  keymapService,
} from '@src/registry/contracts/keymap'
import { APP_COMMAND_IDS } from '@src/registry/extensions/commands/appCommands'
import { projectSession } from '@src/registry/contracts/projectSession'
import { useSelector } from '@xstate/react'
import { memo } from 'react'

export type SceneProps = ToolbarInputs & {
  hasEdits: boolean
  isExecuting: boolean
}
const Toolbar_ = memo((props: ToolbarProps & SceneProps) => {
  useSignals()
  const app = useApp()
  const registeredCommands = useSelector(
    app.commands.actor,
    (state) => state.context.commands
  )
  const activeDialogCommandKey = useSelector(app.commands.actor, (state) => {
    const command = state.context.selectedCommand
    return !state.matches('Closed') &&
      command &&
      isModelingDialogCommand(command)
      ? commandKey(command)
      : undefined
  })
  const keymap = app.registry.required(keymapService)
  const keymapTree = keymap.keymap.value
  const platform = usePlatform()
  const executionService =
    app.registry.optional(projectSession)?.executingEditor.value
  const keymapScopes = app.registry.observe(keymapScopesFacet).value
  const toolbarConfig = useToolbarConfig()
  return (
    <ModelingMachineToolbar
      {...props}
      host={{
        toolbarConfig,
        registeredCommands,
        activeDialogCommandKey,
        keymapTree,
        keymapScopes,
        platform,
        execute: executionService
          ? {
              run: () => executionService.executeCode(),
              keystrokes: findKeymapItemForCommand(
                keymapTree,
                APP_COMMAND_IDS.editor.render,
                keymap.getCurrentScopes(),
                keymapScopes
              )?.keystrokes,
            }
          : undefined,
        toasts: toolbarToastsSignal.value,
      }}
    />
  )
})
export function Toolbar(props: SceneProps) {
  const { settings } = useApp()
  const settingsValues = settings.useSettings()

  const { overallState, immediateState } = useNetworkContext()
  const { isStreamReady, isStreamAcceptingInput } = useAppState()
  const disableModelingForUnrenderedChanges =
    shouldDisableModelingForUnrenderedChanges({
      settings: settingsValues,
      hasEditsSinceLastExecution: props.hasEdits,
    })

  return (
    <Toolbar_
      {...props}
      overallState={overallState}
      immediateState={immediateState}
      isStreamReady={isStreamReady}
      isStreamAcceptingInput={isStreamAcceptingInput}
      disableModelingForUnrenderedChanges={disableModelingForUnrenderedChanges}
    />
  )
}
