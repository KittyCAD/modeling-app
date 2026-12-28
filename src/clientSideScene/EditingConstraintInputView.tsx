import type { SketchHandle } from '@src/lib/kcl/sketch/session'
import type { SketchSnapshot } from '@src/lib/kcl/sketch/controller'
import { useSignals } from '@preact/signals-react/runtime'
import type { InteractionInputs } from '@src/lib/kcl/modeling/inputs'
import type { ModelingResults } from '@src/lib/kcl/execution/results'
import type { SceneInput } from '@src/lib/kcl/scene/controls'
import { submitConstraintEdit } from '@src/clientSideScene/submitConstraintEdit'
import { KclInputView } from '@src/components/KclInputView'
import type { AppSettingsSystem } from '@src/lib/app'
import { jsAppSettings } from '@src/lib/settings/settingsUtils'
import {
  calculateDimensionLabelScreenPosition,
  getConstraintObject,
  isConstraintWithSource,
} from '@src/machines/sketchSolve/constraints/constraintUtils'
import { use, useCallback, useEffect, useState } from 'react'

export const EditingConstraintInputView = ({
  sketch,
  sceneInfra,
  rustContext,
  variablesSignal,
  settings,
}: {
  sketch?: Pick<SketchHandle, 'snapshot' | 'send' | 'getSnapshot'>
  rustContext: InteractionInputs['rustContext']
  sceneInfra: SceneInput['sceneInfra']
  variablesSignal: ModelingResults['variablesSignal']
  settings: AppSettingsSystem
}) => {
  useSignals()

  const currentSettings = settings.useSettings()
  const wasm = use(rustContext.wasmInstancePromise)
  const state = sketch?.snapshot.value
  const editingConstraintId = state?.context.editingConstraintId
  const [position, setPosition] = useState<[number, number]>(() => {
    return (
      (editingConstraintId !== undefined &&
        calculateDimensionLabelScreenPosition(
          editingConstraintId,
          state,
          sceneInfra
        )) || [0, 0]
    )
  })

  useEffect(() => {
    if (editingConstraintId === undefined) return

    const updatePosition = () => {
      const pos = calculateDimensionLabelScreenPosition(
        editingConstraintId,
        state,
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
  }, [editingConstraintId, state, sceneInfra])

  const sketchSolveActor = sketch

  const onEditSubmit = useCallback(
    async (value: string) => {
      await submitConstraintEdit({
        sketchSolveActor,
        rustContext,
        editingConstraintId: editingConstraintId!,
        value,
        settings: jsAppSettings(rustContext.settingsActor),
      })
    },
    [sketchSolveActor, rustContext, editingConstraintId]
  )

  const onEditCancel = useCallback(() => {
    sketchSolveActor?.send({ type: 'stop editing constraint' })
  }, [sketchSolveActor])

  return editingConstraintId !== undefined ? (
    <KclInputView
      host={{
        settings: currentSettings,
        wasm,
        variables: variablesSignal.value,
      }}
      initialValue={getInitialDimension(editingConstraintId, state)}
      x={position[0]}
      y={position[1]}
      onSubmit={onEditSubmit}
      onCancel={onEditCancel}
    />
  ) : null
}

function getInitialDimension(
  editingConstraintId: number,
  state: SketchSnapshot | undefined
) {
  let initialDimension = ''
  const constraintObject = getConstraintObject(editingConstraintId, state)
  if (constraintObject && isConstraintWithSource(constraintObject)) {
    initialDimension = constraintObject.kind.constraint.source.expr ?? ''
  }
  return initialDimension
}
