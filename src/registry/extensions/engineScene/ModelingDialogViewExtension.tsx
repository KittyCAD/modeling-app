import { useDialogReset } from '@src/components/ModelingDialog/useDialogReset'
import { useApp } from '@src/lib/boot'
import { isModelingDialogCommand } from '@src/lib/commandUtils'
import { commandScopeService } from '@src/registry/contracts/commands'
import type { EngineSceneViewExtensionProps } from '@src/registry/contracts/engineScene'
import { lazy, Suspense, useRef } from 'react'

const ModelingDialog = lazy(
  () => import('@src/components/ModelingDialog/ModelingDialog')
)

export function ModelingDialogViewExtension({
  fields,
  selectionRanges,
  modelingSend,
}: EngineSceneViewExtensionProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const { commands, settings, wasmPromise, registry } = useApp()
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
      className="pointer-events-none absolute inset-2 flex min-h-0 items-start justify-end pt-[4.5rem]"
    >
      <Suspense fallback={null}>
        <ModelingDialog
          containerRef={containerRef}
          model={fields}
          cameraControls={fields.sceneInfra.camControls}
          commands={commands}
          settings={settings}
          wasmPromise={wasmPromise}
          commandScopes={registry.optional(commandScopeService)}
          selectionRanges={selectionRanges}
          modelingSend={modelingSend}
        />
      </Suspense>
    </div>
  )
}
