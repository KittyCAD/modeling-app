import { getBodiesFromArtifactGraph } from '@src/lang/std/artifactGraph'
import type {
  ArtifactGraph,
  FeatureTreeReader,
  OperationsByModule,
} from '@src/lang/wasm'
import { featureTreeOperationCount } from '@src/lib/kcl/featureTree/rows'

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
  if (running || hasParseErrors || hasUnrenderedChanges) {
    return {
      operations: lastSuccessfulOperations,
      code: lastSuccessfulCode,
      readOnly: true,
    }
  }

  const displayedOperations = failedOperations.length
    ? failedOperations.reduce((longest, candidate) =>
        featureTreeOperationCount(candidate) >
        featureTreeOperationCount(longest)
          ? candidate
          : longest
      )
    : operations

  return { operations: displayedOperations, code, readOnly: false }
}

/** Each pattern copy has its own row and visibility even when it shares an artifact. */
export function buildFeatureTreeBodies(
  artifactGraph: ArtifactGraph,
  reader?: Pick<FeatureTreeReader, 'getHiddenMask'>
) {
  const bodies = Array.from(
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
        engineEntityId: artifact.type === 'pattern' ? id : undefined,
        patternIndex,
      }
    }
  )
  const hiddenIds = new Set<string>()
  if (reader && bodies.length) {
    const candidates = new Set<string>()
    for (const { id, artifact, patternIndex } of bodies) {
      candidates.add(id)
      if (artifact.type === 'pattern' && patternIndex === 0) {
        candidates.add(artifact.sourceId)
      }
    }
    const ids = Array.from(candidates)
    const mask = reader.getHiddenMask(ids)
    ids.forEach((id, index) => {
      if (mask[index]) hiddenIds.add(id)
    })
  }

  return bodies.map((body) => {
    const { id, artifact, patternIndex } = body
    const fallbackId =
      artifact.type === 'pattern' && patternIndex === 0
        ? artifact.sourceId
        : undefined
    return {
      ...body,
      hideId: hiddenIds.has(id)
        ? id
        : fallbackId !== undefined && hiddenIds.has(fallbackId)
          ? fallbackId
          : undefined,
    }
  })
}
