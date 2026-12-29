import type { SourceRange, Artifact } from '@src/lang/wasm'
import { getNodePathFromSourceRange } from '@src/lang/queryAstNodePathUtils'
import type { ModelingEdit } from '@src/lang/modelingWorkflows'
import type {
  SceneGraphDelta,
  SourceDelta,
} from '@rust/kcl-lib/bindings/FrontendApi'
import type { ImportStatement } from '@rust/kcl-lib/bindings/ImportStatement'
import type { ModelingResults } from '@src/lib/kcl/execution/results'
import type { SceneInput } from '@src/lib/kcl/scene/controls'
import type { ControllerTarget } from '@src/lib/kcl/modeling/interaction'
import { executeAstMock } from '@src/lang/executeAstMock'
import { programUsesKclV3 } from '@src/lang/kclLanguageVersion'
import { updateModelingState } from '@src/lang/modelingWorkflows'
import { deleteFromSelection } from '@src/lang/modifyAst/deleteFromSelection'
import { rewireAfterDelete } from '@src/lang/modifyAst/rewire'
import { getNodeFromPath, resolveToCodeRef } from '@src/lang/queryAst'
import { EXECUTION_TYPE_REAL, SKETCH_FILE_VERSION } from '@src/lib/constants'
import type RustContext from '@src/lib/rustContext'
import { jsAppSettings } from '@src/lib/settings/settingsUtils'
import { err, isErr } from '@src/lib/trap'
import type { Selection } from '@src/machines/modelingSharedTypes'

export const deletionErrorMessage =
  'Unable to delete selection. Please edit manually in code pane.'

function clearSelectionAfterDelete(kclManager: DeletionModel) {
  kclManager.controller?.send({
    type: 'Set selection',
    data: {
      selectionType: 'completeSelection',
      selection: { graphSelections: [], otherSelections: [] },
    },
  })
}

export async function deleteSelectionPromise({
  selection,
  systemDeps,
}: {
  selection: Selection
  systemDeps: {
    kclManager: DeletionModel
    rustContext: RustContext
  }
}): Promise<Error | undefined> {
  const ast = systemDeps.kclManager.ast
  const resolvedSelection = resolveToCodeRef(
    selection,
    systemDeps.kclManager.artifactGraph
  )
  if (!resolvedSelection) {
    return new Error(deletionErrorMessage)
  }
  const wasmInstance = await systemDeps.kclManager.wasmInstancePromise
  const selectedImport = getNodeFromPath<ImportStatement>(
    ast,
    resolvedSelection.codeRef.pathToNode,
    wasmInstance,
    'ImportStatement'
  )
  // Imported artifacts share the import's code reference. Delete the import,
  // rather than dispatching deletion to one of its internal sketches or faces.
  const artifact =
    !isErr(selectedImport) && selectedImport.node.type === 'ImportStatement'
      ? undefined
      : resolvedSelection.artifact

  // Filtering on type here for Rust API based deletion, as this is the point of convergence
  // of deletion calls, from the feature tree but also Delete hotkey globally.
  if (
    artifact?.type === 'sketchBlock' ||
    artifact?.type === 'sketchBlockConstraint'
  ) {
    let result:
      | {
          kclSource: SourceDelta
          sceneGraphDelta: SceneGraphDelta
        }
      | undefined = undefined
    try {
      const settings = jsAppSettings(systemDeps.rustContext.settingsActor)
      switch (artifact.type) {
        case 'sketchBlock':
          result = await systemDeps.rustContext.deleteSketch(
            SKETCH_FILE_VERSION,
            artifact.sketchId,
            settings
          )
          break
        case 'sketchBlockConstraint':
          result = await systemDeps.rustContext.deleteObjects(
            SKETCH_FILE_VERSION,
            artifact.sketchId,
            [artifact.constraintId],
            [],
            settings
          )
          break
        default:
          return new Error('Should never happen at runtime')
      }
    } catch (e) {
      console.error('Error deleting sketch:', e)
      return e as Error
    }

    systemDeps.kclManager.source.updateCodeEditor(result.kclSource.text, {
      shouldExecute: true,
      shouldWriteToDisk: true,
    })
    clearSelectionAfterDelete(systemDeps.kclManager)
    return
  }

  // AST based deletion, we should stop adding cases in there
  const modifiedAst = await deleteFromSelection(
    ast,
    { codeRef: resolvedSelection.codeRef, artifact },
    systemDeps.kclManager.variables,
    systemDeps.kclManager.artifactGraph,
    wasmInstance,
    systemDeps.kclManager.sceneEntitiesManager.getFaceDetails.bind(
      systemDeps.kclManager.sceneEntitiesManager
    )
  )
  if (err(modifiedAst)) {
    return new Error(deletionErrorMessage)
  }

  // KCL 3.0 if-arm scoping follows the language version of the executed
  // entry point, which is the open file's program for in-app execution.
  // (When editing a sub-module whose project entry point declares a
  // different version, this can diverge; accepted for now.)
  const useV3ArmScoping = programUsesKclV3(ast, wasmInstance)
  const rewiredAst = rewireAfterDelete(ast, modifiedAst, { useV3ArmScoping })
  if (err(rewiredAst)) {
    // A reference to the deleted feature has no safe replacement. The
    // un-rewired AST would carry that same dangling reference, and mock
    // execution only validates code it runs, so reject the delete outright.
    return new Error(deletionErrorMessage)
  }

  const rewiredExecute = await executeAstMock({
    ast: rewiredAst,
    rustContext: systemDeps.rustContext,
  })
  if (rewiredExecute.errors.length) {
    return new Error(deletionErrorMessage)
  }

  await updateModelingState(
    rewiredAst,
    EXECUTION_TYPE_REAL,
    systemDeps.kclManager,
    {
      isDeleting: true,
    }
  )
  clearSelectionAfterDelete(systemDeps.kclManager)
}

export type DeletionModel = ModelingEdit &
  Pick<SceneInput, 'sceneEntitiesManager'> &
  ControllerTarget &
  Pick<ModelingResults, 'ast' | 'artifactGraph' | 'variables'>

/** Delete exactly the operation requested, independent of the current selection. */
export async function deleteOperation(
  model: DeletionModel,
  range: SourceRange,
  artifact?: Artifact
) {
  return deleteSelectionPromise({
    selection: {
      codeRef: {
        range,
        pathToNode: getNodePathFromSourceRange(model.ast, range),
      },
      artifact,
    },
    systemDeps: { kclManager: model, rustContext: model.rustContext },
  })
}
