import type { Operation, OpKclValue } from '@rust/kcl-lib/bindings/Operation'
import type { Artifact, ArtifactGraph, SourceRange } from '@src/lang/wasm'
import { assertParse, defaultNodePath, getAllOperations } from '@src/lang/wasm'
import {
  type FeatureTreeVisibilityState,
  resolveFeatureTreeVisibility,
} from '@src/lib/kcl/featureTree'
import { enginelessExecutor } from '@src/lib/testHelpers'
import { buildTheWorldAndNoEngineConnection } from '@src/unitTestUtils'
import { describe, expect, it } from 'vitest'

function range(start: number, end: number, moduleId = 0): SourceRange {
  return [start, end, moduleId]
}

function sketchSolveOperation(sourceRange: SourceRange): Operation {
  return {
    type: 'GroupBegin',
    group: {
      type: 'SketchBlock',
      sketchId: 1,
    },
    nodePath: defaultNodePath(),
    sourceRange,
  }
}

function helixOperation(sourceRange: SourceRange): Operation {
  return {
    type: 'StdLibCall',
    name: 'helix',
    unlabeledArg: null,
    labeledArgs: {},
    nodePath: defaultNodePath(),
    sourceRange,
    isError: false,
  }
}

function hideOperation(sourceRange: SourceRange, value: OpKclValue): Operation {
  return {
    type: 'StdLibCall',
    name: 'hide',
    unlabeledArg: {
      sourceRange,
      value,
    },
    labeledArgs: {},
    nodePath: defaultNodePath(),
    sourceRange,
    isError: false,
  }
}

function sketchBlockArtifact(
  id: string,
  sourceRange: SourceRange,
  pathId?: string
): Artifact {
  return {
    type: 'sketchBlock',
    id,
    pathId,
    planeId: null,
    sketchId: 1,
    visualEditingDisabled: false,
    codeRef: {
      range: sourceRange,
      nodePath: defaultNodePath(),
      pathToNode: [],
    },
  }
}

function helixArtifact(id: string, sourceRange: SourceRange): Artifact {
  return {
    type: 'helix',
    id,
    axisId: null,
    codeRef: {
      range: sourceRange,
      nodePath: defaultNodePath(),
      pathToNode: [],
    },
    trajectorySweepId: null,
    consumed: false,
  }
}

function pathArtifact(id: string, sourceRange: SourceRange): Artifact {
  return {
    type: 'path',
    subType: 'sketch',
    id,
    planeId: 'plane-artifact',
    segIds: [],
    consumed: false,
    trajectorySweepId: null,
    codeRef: {
      range: sourceRange,
      nodePath: defaultNodePath(),
      pathToNode: [],
    },
  }
}

function toArtifactGraph(artifacts: Artifact[]): ArtifactGraph {
  const graph: ArtifactGraph = new Map()
  for (const artifact of artifacts) {
    graph.set(artifact.id, artifact)
  }
  return graph
}

function expectHidden(
  visibilityState: FeatureTreeVisibilityState
): asserts visibilityState is FeatureTreeVisibilityState & {
  hideOperation: NonNullable<FeatureTreeVisibilityState['hideOperation']>
  targetArtifact: NonNullable<FeatureTreeVisibilityState['targetArtifact']>
} {
  expect(visibilityState.hideOperation).toBeDefined()
  expect(visibilityState.targetArtifact).toBeDefined()
}

describe('resolveFeatureTreeVisibility', () => {
  it('keeps a sketch hidden when its last line is removed and redrawn', async () => {
    const { instance, rustContext } = await buildTheWorldAndNoEngineConnection()
    const line = 'line1 = line(start = [0mm, 0mm], end = [10mm, 0mm])'

    for (const body of [line, '', line]) {
      const code = `@settings(kclVersion = 3.0)
sketch003 = sketch(on = YZ) {
  ${body}
}
hidden003 = hide(sketch003)`
      const result = await enginelessExecutor(
        assertParse(code, instance),
        rustContext,
        false
      )
      const operations = getAllOperations(result.operations)
      const item = operations.find(
        (op) => op.type === 'GroupBegin' && op.group.type === 'SketchBlock'
      )
      if (!item) throw new Error('Missing sketch operation')

      const visibility = resolveFeatureTreeVisibility({
        item,
        operations,
        artifactGraph: result.artifactGraph,
      })
      expect(visibility.canToggleVisibility).toBe(true)
      expect(visibility.disabledReason).toBeUndefined()
      expectHidden(visibility)
    }
  })

  it('explains why a visible sketch without a path cannot be hidden', () => {
    const sketchRange = range(0, 30)
    const visibility = resolveFeatureTreeVisibility({
      item: sketchSolveOperation(sketchRange),
      operations: [],
      artifactGraph: toArtifactGraph([
        sketchBlockArtifact('empty', sketchRange),
      ]),
    })

    expect(visibility.canToggleVisibility).toBe(false)
    expect(visibility.disabledReason).toBe(
      'This sketch has no geometry to hide.'
    )
  })

  it('resolves sketch visibility via artifact-id hide matching', () => {
    const sketchDeclaration = 'sketch001 = sketch(on = XY) {}'
    const code = `${sketchDeclaration}\nhide(sketch001)`
    const sketchRange = range(0, sketchDeclaration.length)
    const hideRange = range(code.indexOf('hide('), code.length)

    const item = sketchSolveOperation(sketchRange)
    const hideOp = hideOperation(hideRange, {
      type: 'Sketch',
      value: { artifactId: 'sketch-artifact' },
    })
    const artifact = sketchBlockArtifact('sketch-artifact', sketchRange)

    const visibilityState = resolveFeatureTreeVisibility({
      item,
      operations: [hideOp],
      artifactGraph: toArtifactGraph([artifact]),
    })

    expect(visibilityState.canToggleVisibility).toBe(true)
    expectHidden(visibilityState)
    expect(visibilityState.hideOperation).toBe(hideOp)
    expect(visibilityState.targetArtifact.id).toBe('sketch-artifact')
  })

  it('resolves sketch visibility when hide references a sibling path artifact id', () => {
    const sketchDeclaration = 'sketch001 = sketch(on = XY) {}'
    const code = `${sketchDeclaration}\nhide(sketch001)`
    const sketchRange = range(0, sketchDeclaration.length)
    const hideRange = range(code.indexOf('hide('), code.length)

    const item = sketchSolveOperation(sketchRange)
    const hideOp = hideOperation(hideRange, {
      type: 'Sketch',
      value: { artifactId: 'path-artifact' },
    })
    const artifact = sketchBlockArtifact('sketch-artifact', sketchRange)
    const path = pathArtifact('path-artifact', sketchRange)

    const visibilityState = resolveFeatureTreeVisibility({
      item,
      operations: [hideOp],
      artifactGraph: toArtifactGraph([artifact, path]),
    })

    expect(visibilityState.canToggleVisibility).toBe(true)
    expect(visibilityState.hideOperation).toBe(hideOp)
    expect(visibilityState.targetArtifact?.id).toBe('sketch-artifact')
  })

  it('disables sketch visibility toggle when no sketchBlock artifact is found', () => {
    const sketchRange = range(0, 20)
    const item = sketchSolveOperation(sketchRange)

    const visibilityState = resolveFeatureTreeVisibility({
      item,
      operations: [],
      artifactGraph: new Map(),
    })

    expect(visibilityState.canToggleVisibility).toBe(false)
    expect(visibilityState.hideOperation).toBeUndefined()
    expect(visibilityState.targetArtifact).toBeUndefined()
  })

  it('resolves helix visibility using artifact-id hide matching', () => {
    const code = 'helix001 = helix()'
    const helixRange = range(0, code.length)
    const item = helixOperation(helixRange)
    const artifact = helixArtifact('helix-artifact', helixRange)
    const hideOp = hideOperation(range(0, 12), {
      type: 'Helix',
      value: { artifactId: 'helix-artifact' },
    })

    const visibilityState = resolveFeatureTreeVisibility({
      item,
      operations: [hideOp],
      artifactGraph: toArtifactGraph([artifact]),
    })

    expect(visibilityState.canToggleVisibility).toBe(true)
    expectHidden(visibilityState)
    expect(visibilityState.hideOperation).toBe(hideOp)
    expect(visibilityState.targetArtifact.id).toBe('helix-artifact')
  })

  it('does not resolve when hide targets a different sketch artifact', () => {
    const sketchDeclaration =
      'sketch001 = sketch(on = XY) { line1 = line(start = [0mm, 0mm], end = [10mm, 0mm]) }'
    const code = `${sketchDeclaration}\nhide(sketch999)`
    const sketchRange = range(0, sketchDeclaration.length)
    const hideRange = range(code.indexOf('hide('), code.length)

    const item = sketchSolveOperation(sketchRange)
    const hideOp = hideOperation(hideRange, {
      type: 'Sketch',
      value: { artifactId: 'different-artifact' },
    })
    const artifact = sketchBlockArtifact(
      'sketch-artifact',
      sketchRange,
      'path-id'
    )

    const visibilityState = resolveFeatureTreeVisibility({
      item,
      operations: [hideOp],
      artifactGraph: toArtifactGraph([artifact]),
    })

    expect(visibilityState.canToggleVisibility).toBe(true)
    expect(visibilityState.hideOperation).toBeUndefined()
    expect(visibilityState.targetArtifact?.id).toBe('sketch-artifact')
  })
})
