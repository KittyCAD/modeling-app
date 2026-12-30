import type { SketchHandle } from '@src/lib/kcl/sketch/session'
import { useSignals } from '@preact/signals-react/runtime'
import type { InteractionInputs } from '@src/lib/kcl/modeling/inputs'
import type { ModelingResults } from '@src/lib/kcl/execution/results'
import type { SceneInput } from '@src/lib/kcl/scene/controls'
import {
  submitConstraintEdit,
  type ConstraintEditor,
} from '@src/clientSideScene/submitConstraintEdit'
import { KclInputView } from '@src/components/KclInputView'
import type { AppSettingsSystem } from '@src/lib/app'
import { jsAppSettings } from '@src/lib/settings/settingsUtils'
import { calculateDimensionLabelScreenPosition } from '@src/machines/sketchSolve/constraints/constraintUtils'
import { use, useCallback, useEffect, useState } from 'react'

export const EditingConstraintInputView = ({
  sketch,
  sceneInfra,
  rustContext,
  variablesSignal,
  settings,
}: {
  sketch?: Pick<SketchHandle, 'dimension'> & ConstraintEditor
  rustContext: InteractionInputs['rustContext']
  sceneInfra: SceneInput['sceneInfra']
  variablesSignal: ModelingResults['variablesSignal']
  settings: AppSettingsSystem
}) => {
  useSignals()

  const currentSettings = settings.useSettings()
  const wasm = use(rustContext.wasmInstancePromise)
  const dimension = sketch?.dimension.value
  const editingConstraintId = dimension?.id
  const [position, setPosition] = useState<[number, number]>(() => {
    return (
      (editingConstraintId !== undefined &&
        calculateDimensionLabelScreenPosition(
          editingConstraintId,
          sceneInfra
        )) || [0, 0]
    )
  })

  useEffect(() => {
    if (editingConstraintId === undefined) return

    const updatePosition = () => {
      const pos = calculateDimensionLabelScreenPosition(
        editingConstraintId,
        sceneInfra
      )
      if (pos) {
        setPosition(pos)
      }
    }

    updatePosition()
    // If camera changes, label position might change so need to update
    const removeListener =
      sceneInfra.camControls.cameraChange.add(updatePosition)

    // Stop listening when editingConstraintId becomes undefined (we're no longer editing) and on unmount
    return removeListener
  }, [editingConstraintId, sceneInfra])

  const onEditSubmit = useCallback(
    async (value: string) => {
      if (!sketch || editingConstraintId === undefined) return
      await submitConstraintEdit({
        sketchSolveActor: sketch,
        rustContext,
        editingConstraintId,
        value,
        settings: jsAppSettings(rustContext.settingsActor),
      })
    },
    [sketch, rustContext, editingConstraintId]
  )

  const onEditCancel = useCallback(() => {
    sketch?.send({ type: 'stop editing constraint' })
  }, [sketch])

  return editingConstraintId !== undefined ? (
    <KclInputView
      host={{
        settings: currentSettings,
        wasm,
        variables: variablesSignal.value,
      }}
      initialValue={dimension?.expression ?? ''}
      x={position[0]}
      y={position[1]}
      onSubmit={onEditSubmit}
      onCancel={onEditCancel}
    />
  ) : null
}
