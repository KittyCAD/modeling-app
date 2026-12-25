import {
  getCodeRefsByArtifactId,
  getSourceSegmentArtifact,
  type CodeRef,
} from '@src/lang/std/artifactGraph'
import type { Artifact, ArtifactGraph } from '@src/lang/wasm'
import { getEntityRefId } from '@src/lib/kcl/scene/entityReference'
import {
  isSelections,
  type EntityReference,
  type Selections,
} from '@src/machines/modelingSharedTypes'

const inFunction = (codeRef?: CodeRef) =>
  codeRef?.pathToNode.some(([, owner]) => owner === 'FunctionExpression') ??
  false

export function validateSelectionScope(
  selections: Selections,
  artifactGraph: ArtifactGraph
): Error | undefined {
  const artifactInFunction = (artifact: Artifact): boolean => {
    if (
      artifact.type === 'wall' ||
      artifact.type === 'cap' ||
      artifact.type === 'sweepEdge'
    ) {
      const sweep = artifact.sweepId
        ? artifactGraph.get(artifact.sweepId)
        : undefined
      if (sweep?.type === 'sweep') {
        const source = sweep.sourceSweepId
          ? artifactGraph.get(sweep.sourceSweepId)
          : undefined
        if (
          inFunction(sweep.codeRef) ||
          (source?.type === 'sweep' && inFunction(source.codeRef))
        ) {
          return true
        }
      }
      return (
        artifact.type !== 'cap' &&
        inFunction(
          getSourceSegmentArtifact(artifact.segId, artifactGraph)?.codeRef
        )
      )
    }
    if ('codeRef' in artifact) return inFunction(artifact.codeRef)
    return (
      getCodeRefsByArtifactId(artifact.id, artifactGraph)?.some(inFunction) ??
      false
    )
  }

  const artifactIdInFunction = (id?: string) => {
    const artifact = id ? artifactGraph.get(id) : undefined
    return artifact ? artifactInFunction(artifact) : false
  }

  const referenceInFunction = (ref: EntityReference) => {
    if (ref.type === 'edge') {
      return (
        ref.side_faces.some(artifactIdInFunction) ||
        ref.end_faces?.some(artifactIdInFunction)
      )
    }
    if (ref.type === 'vertex') {
      return ref.side_faces.some(artifactIdInFunction)
    }
    return artifactIdInFunction(getEntityRefId(ref))
  }

  // Body-only command arguments are already coerced to the selected body.
  // Its own declaration determines scope, even for a Boolean of local solids.
  const graphSelectionInFunction = selections.graphSelections.some(
    ({ entityRef, artifact, codeRef }) => {
      if (entityRef?.type === 'edge' || entityRef?.type === 'vertex') {
        return referenceInFunction(entityRef)
      }
      const id = entityRef ? getEntityRefId(entityRef) : undefined
      const selectedArtifact =
        artifact ?? (id ? artifactGraph.get(id) : undefined)
      return selectedArtifact
        ? artifactInFunction(selectedArtifact)
        : inFunction(codeRef)
    }
  )
  if (
    graphSelectionInFunction ||
    selections.otherSelections.some((selection) => {
      if (typeof selection !== 'object' || !('type' in selection)) return false
      if (selection.type === 'engineRegion') {
        return artifactIdInFunction(selection.sketchId)
      }
      if (selection.type === 'enginePrimitive') {
        return (
          (selection.edgeReference &&
            referenceInFunction(selection.edgeReference)) ||
          artifactIdInFunction(selection.entityId) ||
          artifactIdInFunction(selection.parentEntityId)
        )
      }
      return false
    })
  ) {
    return new Error(
      'One or more selections refer to geometry defined inside a KCL function. Move that geometry outside the function and try again.'
    )
  }
}

export function validateCodemodSelections(
  args: unknown,
  artifactGraph: ArtifactGraph
): Error | undefined {
  if (!args || typeof args !== 'object') return
  // Edits can carry old selections for display while preserving the original arguments.
  if ('nodeToEdit' in args && args.nodeToEdit) return

  for (const arg of Object.values(args)) {
    if (!isSelections(arg)) continue
    const scopeError = validateSelectionScope(arg, artifactGraph)
    if (scopeError) return scopeError
  }
}
