import { codeCursor, sketchAtCursor } from '@src/lib/kcl/machine/codeSketch'
import { useMenuListener } from '@src/hooks/useMenu'
import { findKeymapItemForCommand } from '@src/registry/contracts/keymap'
import {
  KCL_RENDER_COMMAND,
  KCL_RENDER_SCOPE,
} from '@src/lib/kcl/registry/renderCommands'
import { machineDialogPicking } from '@src/lib/kcl/machine/dialogPicking'
import type { SelectionArgument } from '@src/components/ModelingDialog/arguments'
import { useSignals } from '@preact/signals-react/runtime'
import { useSelector } from '@xstate/react'
import { useRef, useCallback } from 'react'
import { ClientSideSceneView } from '@src/clientSideScene/ClientSideSceneView'
import { ActionButton } from '@src/components/ActionButton'
import { ModelingMachineToolbar } from '@src/components/Toolbar/ModelingMachineToolbar'
import type { ToolbarViewEntry } from '@src/components/Toolbar/ToolbarView'
import ModelingDialog from '@src/components/ModelingDialog/ModelingDialog'
import { ModelingMachineContext } from '@src/machines/modelingMachineContext'
import { NetworkHealthState } from '@src/hooks/useNetworkStatus'
import usePlatform from '@src/hooks/usePlatform'
import { EngineConnectionStateType } from '@src/lib/engineConnection/utils'
import { commandKey, isModelingDialogCommand } from '@src/lib/commandUtils'
import type { MachineModelingOwner } from '@src/lib/kcl/machine/host'
import type { ModelingBehaviorContext } from '@src/lib/kcl/modeling/behavior'
import { toolbarToastsSignal } from '@src/lib/toolbarToast'
import type { LegacyProjectMetadata } from '@src/lib/project'

function PreviewSketchButton({
  items,
}: {
  items: readonly ToolbarViewEntry[]
}) {
  const sketch = items.find((item) => item !== 'break' && item.id === 'sketch')
  if (!sketch || sketch === 'break' || !('onClick' in sketch)) return null
  return (
    <ActionButton
      Element="button"
      type="button"
      tabIndex={0}
      aria-label={sketch.title}
      className="pointer-events-auto mt-2 h-7 gap-1 rounded bg-2 pl-1 shadow-sm hover:bg-3 disabled:opacity-50"
      iconStart={{
        icon: sketch.icon,
        iconColor: sketch.iconColor,
        bgClassName: '!bg-transparent',
      }}
      title={sketch.disabledReason ?? sketch.tooltipTitle}
      disabled={sketch.disabled}
      onClick={sketch.onClick}
    >
      {sketch.title}
    </ActionButton>
  )
}

/** Reuse the file route's machine-driven views with the manager, commands, and scene owned by this editor view. */
export function MachineModelingView({
  owner,
  context,
}: {
  owner: MachineModelingOwner
  context: ModelingBehaviorContext
}) {
  useSignals()
  useMenuListener(({ menuLabel }) => {
    if (menuLabel === 'Design.Start sketch') {
      owner.actor.send({ type: 'Enter sketch', data: { forceNewSketch: true } })
    }
  })
  const modelingSnapshot = owner.modelingSnapshot.value
  const commands = useSelector(owner.commands.actor, (snapshot) => snapshot)
  const project = useRef<LegacyProjectMetadata | undefined>(undefined)
  project.current = owner.model.systemDeps.project.value
  const container = useRef<HTMLDivElement>(null)
  const platform = usePlatform()
  const current = commands.context.selectedCommand
  const ownsCommand = current?.machineActor === owner.actor
  const dialogOpen =
    ownsCommand &&
    !commands.matches('Closed') &&
    current &&
    isModelingDialogCommand(current)
  const settings = context.settings.current.value
  const preview = owner.preview.value
  return (
    <ModelingMachineContext.Provider
      value={{
        state: modelingSnapshot,
        context: modelingSnapshot.context,
        send: (event) => owner.actor.send(event),
        actor: owner.actor,
        theProject: project,
      }}
    >
      <ClientSideSceneView
        host={{
          kclManager: owner.model,
          commands: owner.commands,
          settings: context.settings,
          toolbarConfig: owner.toolbarConfig,
        }}
        container={owner.scene.element}
        cameraControls={settings.modeling.mouseControls.current}
        enableTouchControls={settings.modeling.enableTouchControls.current}
      />
      {(!preview || !owner.sketchDisabledReason()) && (
        <div className="toolbar-container pointer-events-none absolute inset-x-0 top-0 z-[19]">
          <ModelingMachineToolbar
            state={modelingSnapshot}
            context={modelingSnapshot.context}
            actor={owner.actor}
            send={(event) => owner.actor.send(event)}
            isExecuting={
              owner.model.isExecutingSignal.value || context.sourceRunning.value
            }
            disableModelingForUnrenderedChanges={context.editor.readOnly.value}
            overallState={NetworkHealthState.Ok}
            immediateState={{
              type: EngineConnectionStateType.ConnectionEstablished,
            }}
            isStreamReady={owner.scene.isConnected()}
            isStreamAcceptingInput={owner.scene.isConnected()}
            host={{
              ToolbarComponent: preview ? PreviewSketchButton : undefined,
              toolbarConfig: owner.toolbarConfig,
              registeredCommands: owner.commandDefinitions.value,
              activeDialogCommandKey: dialogOpen
                ? commandKey(current)
                : undefined,
              keymapTree: owner.keymapTree.value,
              keymapScopes: owner.keymapScopes.value,
              platform,
              wasmInstance: modelingSnapshot.context.wasmInstance,
              ast: owner.model.ast,
              artifactGraph: owner.model.artifactGraph,
              editorHasFocus: false,
              execute: {
                run: context.render,
                keystrokes: findKeymapItemForCommand(
                  owner.keymapTree.value,
                  KCL_RENDER_COMMAND,
                  [KCL_RENDER_SCOPE],
                  owner.keymapScopes.value
                )?.keystrokes,
              },
              toasts: toolbarToastsSignal.value,
            }}
          />
        </div>
      )}
      {dialogOpen && (
        <div
          ref={container}
          className="pointer-events-none absolute inset-2 z-50 flex items-start justify-end pt-[4.5rem]"
        >
          <ModelingDialog
            containerRef={container}
            bindSelectionField={bindSelectionField}
            kclManager={owner.model}
            commands={owner.commands}
            settings={context.settings}
            wasmPromise={context.wasm}
            selectionRanges={modelingSnapshot.context.selectionRanges}
            modelingSend={(event) => owner.actor.send(event)}
          />
        </div>
      )}
    </ModelingMachineContext.Provider>
  )
}
