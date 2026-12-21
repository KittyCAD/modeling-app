import type { ArtifactGraph } from '@src/lang/wasm'
import type { ConnectionManager } from '@src/lib/engineConnection/connectionManager'
import { use, useEffect, useState } from 'react'
import type { Node } from '@rust/kcl-lib/bindings/Node'
import type { Program } from '@src/lang/wasm'
import {
  type SelectionReference,
  getSelectionReferences,
  isDefaultPlaneSelection,
  isEnginePrimitiveSelection,
} from '@src/lib/selections'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { Selections } from '@src/machines/modelingSharedTypes'

export type SelectionReferenceState =
  | { status: 'idle' | 'loading'; references: SelectionReference[] }
  | { status: 'ready'; references: SelectionReference[] }
  | { status: 'error'; references: SelectionReference[]; message: string }

/** Reference lookup borrows the AST, artifacts, and commands from the owning execution. */
export interface SelectionReferenceHost {
  readonly ast: Node<Program>
  artifactGraph: ArtifactGraph
  engineCommandManager: Pick<ConnectionManager, 'sendSceneCommand'>
}

export function useSelectionReferences({
  kclManager,
  wasmPromise,
  selectionRanges,
}: {
  kclManager: SelectionReferenceHost | undefined
  wasmPromise: Promise<ModuleType>
  selectionRanges: Selections
}) {
  const wasmInstance = use(wasmPromise)
  const [state, setState] = useState<SelectionReferenceState>({
    status: 'idle',
    references: [],
  })

  useEffect(() => {
    if (!kclManager) {
      setState({ status: 'idle', references: [] })
      return
    }
    let cancelled = false
    setState({ status: 'loading', references: [] })

    getSelectionReferences({
      graphSelections: selectionRanges.graphSelections,
      defaultPlaneSelections: selectionRanges.otherSelections.filter(
        isDefaultPlaneSelection
      ),
      enginePrimitives: selectionRanges.otherSelections.filter(
        isEnginePrimitiveSelection
      ),
      artifactGraph: kclManager.artifactGraph,
      engineCommandManager: kclManager.engineCommandManager,
      kclManager,
      wasmInstance,
    })
      .then((references) => {
        if (cancelled) {
          return
        }
        setState({ status: 'ready', references })
      })
      .catch((error) => {
        if (cancelled) {
          return
        }
        setState({
          status: 'error',
          references: [],
          message:
            error instanceof Error
              ? error.message
              : 'Unable to resolve selection references.',
        })
      })

    return () => {
      cancelled = true
    }
  }, [selectionRanges, kclManager, wasmInstance])

  return state
}
