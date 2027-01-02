import { codeCursor, sketchAtCursor } from '@src/lib/kcl/machine/codeSketch'
import { useMenuListener } from '@src/hooks/useMenu'
import { shouldDisableModelingForUnrenderedChanges } from '@src/lib/automaticRendering'
import { findKeymapItemForCommand } from '@src/registry/contracts/keymap'
import {
  KCL_RENDER_COMMAND,
  KCL_RENDER_SCOPE,
} from '@src/lib/kcl/registry/renderCommands'
import { machineDialogPicking } from '@src/lib/kcl/machine/dialogPicking'
import type { SelectionArgument } from '@src/components/ModelingDialog/arguments'
import { useSignals } from '@preact/signals-react/runtime'
import { useSignal } from '@preact/signals-react'
import { useSelector } from '@xstate/react'
import { useCallback, useContext, useRef } from 'react'
import { ClientSideSceneView } from '@src/clientSideScene/ClientSideSceneView'
import { ShowToolbarButton } from '@src/lib/kcl/modeling/ShowToolbarButton'
import { ModelingMachineToolbar } from '@src/components/Toolbar/ModelingMachineToolbar'
import ModelingDialog from '@src/components/ModelingDialog/ModelingDialog'
import { useDialogReset } from '@src/components/ModelingDialog/useDialogReset'
import { ModelingMachineContext } from '@src/machines/modelingMachineContext'
import { NetworkHealthState } from '@src/hooks/useNetworkStatus'
import usePlatform from '@src/hooks/usePlatform'
import { EngineConnectionStateType } from '@src/lib/engineConnection/utils'
import { commandKey, isModelingDialogCommand } from '@src/lib/commandUtils'
import type { MachineModelingOwner } from '@src/lib/kcl/machine/host'
import type { ModelingBehaviorContext } from '@src/lib/kcl/modeling/behavior'
import { toolbarToastsSignal } from '@src/lib/toolbarToast'
import type { LegacyProjectMetadata } from '@src/lib/project'
import {
  ModelingToolbarContext,
  type ToolbarMode,
} from '@src/lib/kcl/modeling/toolbarMode'
import styles from './View.module.css'

/** Reuse the file route's machine-driven views with the manager, commands, and scene owned by this editor view. */
export function MachineModelingView({
  owner,
  context,
}: {
  owner: MachineModelingOwner
  context: ModelingBehaviorContext
}) {
  useSignals()
  const placementToolbar = useContext(ModelingToolbarContext)
  useMenuListener(({ menuLabel }) => {
    if (!placementToolbar && menuLabel === 'Design.Start sketch') {
      owner.actor.send({ type: 'Enter sketch', data: { forceNewSketch: true } })
    }
  })
  const modelingSnapshot = owner.modelingSnapshot.value
  const commands = useSelector(owner.commands.actor, (snapshot) => snapshot)
  const resetting = useDialogReset(owner.commands.actor)
  const project = useRef<LegacyProjectMetadata | undefined>(undefined)
  project.current = owner.model.systemDeps.project.value
  const container = useRef<HTMLDivElement>(null)
  const localToolbar = useSignal<ToolbarMode>('compact')
  const toolbar = placementToolbar ?? localToolbar
  const platform = usePlatform()
  const current = commands.context.selectedCommand
  const ownsCommand = current?.machineActor === owner.actor
  const dialogOpen =
    ownsCommand &&
    !commands.matches('Closed') &&
    current &&
    isModelingDialogCommand(current)
  const settings = context.settings.current.value
  const cursor = context.view.codeView.value?.plugin(codeCursor)?.offset.value
  const cursorSketch =
    !context.sourceRunning.value &&
    !owner.model.isExecutingSignal.value &&
    modelingSnapshot.matches('idle')
      ? sketchAtCursor(owner.model.artifactGraph, cursor)
      : undefined
  const readOnly = context.editor.readOnly.value
  const bindSelectionField = useCallback(
    (field: { name: string; arg: SelectionArgument }) => {
      const argument = machineDialogPicking(owner, field)
      owner.pickingArgument.value = argument
      return () => {
        if (owner.pickingArgument.peek() === argument)
          owner.pickingArgument.value = undefined
      }
    },
    [owner]
  )
  const preview = owner.preview.value
  // Always leave Cancel Sketch available while the user is choosing a plane.
  const collapsible =
    placementToolbar && !modelingSnapshot.matches('Sketch no face')
  const hidden = collapsible && toolbar.value === 'hidden'
  const disabledReason = preview ? owner.sketchDisabledReason() : undefined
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
      {hidden && (
        <ShowToolbarButton
          show={() => {
            toolbar.value = 'compact'
          }}
          disabledReason={disabledReason}
        />
      )}
      {!hidden && !disabledReason && (
        <div
          className={`toolbar-container ${styles.toolbarHost} pointer-events-none absolute inset-x-0 top-0 z-[19]`}
        >
          <ModelingMachineToolbar
            state={modelingSnapshot}
            context={modelingSnapshot.context}
            actor={owner.actor}
            send={(event) => owner.actor.send(event)}
            isExecuting={
              owner.model.isExecutingSignal.value || context.sourceRunning.value
            }
            readOnly={readOnly}
            disableModelingForUnrenderedChanges={
              !readOnly &&
              shouldDisableModelingForUnrenderedChanges({
                settings,
                hasEditsSinceLastExecution:
                  owner.model.hasEditsSinceLastExecutionSignal.value,
              })
            }
            overallState={NetworkHealthState.Ok}
            immediateState={{
              type: EngineConnectionStateType.ConnectionEstablished,
            }}
            isStreamReady={owner.scene.isConnected()}
            isStreamAcceptingInput={owner.scene.isConnected()}
            host={{
              previewToolbar:
                preview || collapsible
                  ? {
                      expanded: toolbar.value === 'expanded',
                      toggle: () => {
                        toolbar.value =
                          toolbar.value === 'expanded' ? 'compact' : 'expanded'
                      },
                      hide: collapsible
                        ? () => {
                            toolbar.value = 'hidden'
                          }
                        : undefined,
                      openCommand: owner.openPreviewCommand,
                    }
                  : undefined,
              toolbarConfig: owner.toolbarConfig,
              registeredCommands: owner.toolbarCommands.value,
              activeDialogCommandKey: dialogOpen
                ? commandKey(current)
                : undefined,
              keymapTree: owner.keymapTree.value,
              keymapScopes: owner.keymapScopes.value,
              platform,
              wasmInstance: modelingSnapshot.context.wasmInstance,
              ast: owner.model.ast,
              artifactGraph: owner.model.artifactGraph,
              cursorSketch,
              editorHasFocus: cursor !== undefined,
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
      {dialogOpen && !resetting && (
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
