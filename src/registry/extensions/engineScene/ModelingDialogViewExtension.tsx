import { useSignals } from '@preact/signals-react/runtime'
import { useApp } from '@src/lib/boot'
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
  useSignals()
  const dialog = commands.dialog.value
  if (!dialog) return null
  return (
    <div
      ref={containerRef}
      className="pointer-events-none absolute inset-2 flex min-h-0 items-start justify-end pt-[4.5rem]"
    >
      <Suspense fallback={null}>
        <ModelingDialog
          key={dialog.key}
          containerRef={containerRef}
          model={fields}
          cameraControls={fields.sceneInfra.camControls}
          dialog={dialog}
          theme={settings.current.value.app.theme.current}
          wasmPromise={wasmPromise}
          commandScopes={registry.optional(commandScopeService)}
          selectionRanges={selectionRanges}
          modelingSend={modelingSend}
        />
      </Suspense>
    </div>
  )
}
