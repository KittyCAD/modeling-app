import { useDialogReset } from '@src/components/ModelingDialog/useDialogReset'
import { useApp } from '@src/lib/boot'
import { clearActiveTextFile } from '@src/lib/activeTextFile'
import { isModelingDialogCommand } from '@src/lib/commandUtils'
import { DefaultLayoutPaneID } from '@src/lib/layout'
import { commandScopeService } from '@src/registry/contracts/commands'
import type { EngineSceneViewExtensionProps } from '@src/registry/contracts/engineScene'
import { lazy, Suspense, useRef } from 'react'

const ModelingDialog = lazy(
  () => import('@src/components/ModelingDialog/ModelingDialog')
)

export function ModelingDialogViewExtension({
  modelingState,
  modelingSend,
}: EngineSceneViewExtensionProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const { commands, settings, wasmPromise, registry, layout } = useApp()
  const state = commands.useState()
  const resetting = useDialogReset(commands.actor)
  if (
    resetting ||
    state.matches('Closed') ||
    !isModelingDialogCommand(state.context.selectedCommand)
  )
    return null
  return (
    <div
      ref={containerRef}
      className="pointer-events-none absolute top-20 bottom-2 inset-x-2 flex min-h-0 items-start justify-end"
    >
      <Suspense fallback={null}>
        <ModelingDialog
          containerRef={containerRef}
          kclManager={modelingState.context.kclManager}
          commands={commands}
          settings={settings}
          wasmPromise={wasmPromise}
          commandScopes={registry.optional(commandScopeService)}
          selectionRanges={modelingState.context.selectionRanges}
          modelingSend={modelingSend}
          openCodePreview={() => {
            clearActiveTextFile()
            layout.openPane(DefaultLayoutPaneID.Code)
            return modelingState.context.kclManager.editorView
          }}
        />
      </Suspense>
    </div>
  )
}
