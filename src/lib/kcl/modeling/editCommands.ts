import { liveFields } from '@src/lib/kcl/modeling/inputs'
import type { DeletionModel } from '@src/lang/modifyAst/deleteSelection'
import type { ModelingEdit } from '@src/lang/modelingWorkflows'
import type { Selections } from '@src/machines/modelingSharedTypes'
import type { ModelingResults } from '@src/lib/kcl/execution/results'
import type { SceneInput } from '@src/lib/kcl/scene/controls'
import { updateModelingState } from '@src/lang/modelingWorkflows'
import {
  deleteSelectionPromise,
  deletionErrorMessage,
} from '@src/lang/modifyAst/deleteSelection'
import { addHide } from '@src/lang/modifyAst/transforms'
import { resolveToCodeRef } from '@src/lang/queryAst'
import { EXECUTION_TYPE_REAL } from '@src/lib/constants'
import type RustContext from '@src/lib/rustContext'
import { err } from '@src/lib/trap'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'

const NO_INPUT_PROVIDED_MESSAGE = 'No input provided'

export const deleteSelection = ({
  input: { selectionRanges, systemDeps },
}: {
  input: {
    selectionRanges: Selections
    systemDeps: {
      kclManager: DeletionModel
      rustContext: RustContext
    }
  }
}) => {
  return new Promise((resolve, reject) => {
    if (!selectionRanges) {
      reject(new Error(deletionErrorMessage))
      return
    }
    const firstResolved = selectionRanges.graphSelections[0]
      ? resolveToCodeRef(
          selectionRanges.graphSelections[0],
          systemDeps.kclManager.artifactGraph
        )
      : null
    const selection = firstResolved
    if (!selection) {
      reject(new Error(deletionErrorMessage))
      return
    }
    deleteSelectionPromise({ selection, systemDeps })
      .then((result) => {
        if (err(result)) {
          reject(result)
          return
        }
        resolve(result)
      })
      .catch(reject)
  })
}

export const hideGeometry = async ({
  input,
}: {
  input:
    | {
        data:
          | {
              objects: Selections
            }
          | undefined
        kclManager: ModelingEdit &
          Pick<SceneInput, 'isShiftDown'> &
          Pick<ModelingResults, 'artifactGraph' | 'ast'>
        rustContext: RustContext
        wasmInstance: ModuleType
      }
    | undefined
}) => {
  if (!input || !input.data) {
    return Promise.reject(new Error(NO_INPUT_PROVIDED_MESSAGE))
  }
  const ast = input.kclManager.ast
  const artifactGraph = input.kclManager.artifactGraph
  const result = addHide({
    ...input.data,
    ast,
    artifactGraph,
    wasmInstance: input.wasmInstance,
  })
  if (err(result)) {
    return Promise.reject(result)
  }
  await updateModelingState(
    result.modifiedAst,
    EXECUTION_TYPE_REAL,
    input.kclManager
  )
}

export const geometryInputs = liveFields(
  'ast',
  'code',
  'artifactGraph',
  'variables',
  'fileSettings',
  'controller',
  'sceneEntitiesManager',
  'isShiftDown',
  'engineCommandManager'
)
