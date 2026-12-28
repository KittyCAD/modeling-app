import { useSignal } from '@preact/signals-react'
import { useSignals } from '@preact/signals-react/runtime'
import { ClientSideSceneView } from '@src/clientSideScene/ClientSideSceneView'
import type { SelectionArgument } from '@src/components/ModelingDialog/arguments'
import ModelingDialog from '@src/components/ModelingDialog/ModelingDialog'
import { ModelingMachineToolbar } from '@src/components/Toolbar/ModelingMachineToolbar'
import { useMenuListener } from '@src/hooks/useMenu'
import { NetworkHealthState } from '@src/hooks/useNetworkStatus'
import usePlatform from '@src/hooks/usePlatform'
import { shouldDisableModelingForUnrenderedChanges } from '@src/lib/automaticRendering'
import { commandKey } from '@src/lib/commandUtils'
import { EditorDialogsHost } from '@src/lib/editors/dialogs/EditorDialogsHost'
import { EngineConnectionStateType } from '@src/lib/engineConnection/utils'
import { machineDialogPicking } from '@src/lib/kcl/machine/dialogPicking'
import type { MachineModelingOwner } from '@src/lib/kcl/machine/host'
import type { ModelingBehaviorContext } from '@src/lib/kcl/modeling/behavior'
import { ShowToolbarButton } from '@src/lib/kcl/modeling/ShowToolbarButton'
import {
  ModelingToolbarContext,
  type ToolbarMode,
} from '@src/lib/kcl/modeling/toolbarMode'
import {
  KCL_RENDER_COMMAND,
  KCL_RENDER_SCOPE,
} from '@src/lib/kcl/registry/renderCommands'
import { toolbarToastsSignal } from '@src/lib/toolbarToast'
import { findKeymapItemForCommand } from '@src/registry/contracts/keymap'
import { useCallback, useContext, useRef } from 'react'
import styles from './View.module.css'

/** Bind the editor's scene, commands and execution to its React controls. */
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
  const { model, fields, actor } = owner
  const container = useRef<HTMLDivElement>(null)
  const localToolbar = useSignal<ToolbarMode>('compact')
  const toolbar = placementToolbar ?? localToolbar
  const platform = usePlatform()
  const current = owner.activeDialog.value
  const dialog = owner.commands.dialog.value
  const settings = context.settings.current.value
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
  const readOnly = context.editor.readOnly.value
  const preview = owner.preview.value
  // Always leave Cancel Sketch available while the user is choosing a plane.
  const collapsible = placementToolbar && !actor.pickingPlane.value
  const hidden = collapsible && toolbar.value === 'hidden'
  const disabledReason = preview ? owner.sketchDisabledReason() : undefined
  return (
    <>
      <ClientSideSceneView
        host={{
          sketch: actor.sketch.value,
          inSketchSolveMode: actor.sketching.value,
          tool: actor.activeTool.value,
          otherSelections: actor.selection.value.otherSelections,
          sceneInfra: owner.scene.sceneInfra,
          sceneEntitiesManager: model.sceneEntitiesManager,
          rustContext: owner.rust,
          variablesSignal: fields.variablesSignal,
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
            {...owner.toolbar.value}
            isExecuting={
              model.isExecutingSignal.value || context.sourceRunning.value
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
                      selection: actor.selection.value,
                      ast: model.ast,
                      artifactGraph: model.artifactGraph,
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
              activeDialogCommandKey: current ? commandKey(current) : undefined,
              keymapTree: owner.keymapTree.value,
              keymapScopes: owner.keymapScopes.value,
              platform,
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
      )}{' '}
      <EditorDialogsHost dialogs={context.tools.dialogs} />
      {current && dialog && (
        <div
          ref={container}
          className="pointer-events-none absolute inset-2 z-50 flex items-start justify-end pt-[4.5rem]"
        >
          <ModelingDialog
            key={dialog.key}
            containerRef={container}
            bindSelectionField={bindSelectionField}
            model={fields}
            cameraControls={owner.scene.sceneInfra.camControls}
            dialog={dialog}
            theme={settings.app.theme.current}
            wasmPromise={context.wasm}
            selectionRanges={actor.selection.value}
            modelingSend={(event) => owner.actor.send(event)}
          />
        </div>
      )}
    </>
  )
}
