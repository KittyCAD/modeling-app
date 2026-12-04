import { getBodiesFromArtifactGraph } from '@src/lang/std/artifactGraph'
import {
  countOperations,
  emptyOperationsByModule,
  type ArtifactGraph,
  type OperationsByModule,
} from '@src/lang/wasm'
import type { HideOperation } from '@src/lib/operations'

interface FeatureTreeExecution {
  operations: OperationsByModule
  failedOperations: readonly OperationsByModule[]
  lastSuccessfulOperations: OperationsByModule
  code: string
  lastSuccessfulCode: string
  running: boolean
  hasParseErrors: boolean
  hasUnrenderedChanges: boolean
}

/** Derive the tree from one execution so rows and their reference text stay together. */
export function buildFeatureTreeModel({
  operations,
  failedOperations,
  lastSuccessfulOperations,
  code,
  lastSuccessfulCode,
  running,
  hasParseErrors,
  hasUnrenderedChanges,
}: FeatureTreeExecution) {
  let displayedOperations = operations
  if (!running && hasParseErrors) {
    displayedOperations = lastSuccessfulOperations
  } else if (!running && failedOperations.length) {
    displayedOperations = failedOperations.reduce(
      (longest, candidate) =>
        countOperations(candidate) > countOperations(longest)
          ? candidate
          : longest,
      emptyOperationsByModule()
    )
  }

  const readOnly = hasParseErrors || hasUnrenderedChanges
  return {
    operations: displayedOperations,
    code: readOnly ? lastSuccessfulCode || code : code,
    readOnly,
  }
}

/** Each pattern copy has its own row and visibility even when it shares an artifact. */
export function buildFeatureTreeBodies(
  artifactGraph: ArtifactGraph,
  hideOperations: ReadonlyMap<string, HideOperation>
) {
  return Array.from(
    getBodiesFromArtifactGraph(artifactGraph),
    ([id, artifact], index) => {
      const patternIndex =
        artifact.type === 'pattern'
          ? Math.max(0, artifact.copyIds.indexOf(id) + 1)
          : undefined
      return {
        id,
        artifact,
        artifactGraph,
        label: `Body ${index + 1}`,
        hideOperation:
          hideOperations.get(id) ??
          (artifact.type === 'pattern' && patternIndex === 0
            ? hideOperations.get(artifact.sourceId)
            : undefined),
        engineEntityId: artifact.type === 'pattern' ? id : undefined,
        patternIndex,
      }
    }
  )
}
