import type { Operation } from '@rust/kcl-lib/bindings/Operation'
import type { Artifact, ArtifactGraph, SourceRange } from '@src/lang/wasm'
import { assertParse, defaultNodePath } from '@src/lang/wasm'
import {
  type FeatureTreeVisibilityState,
  resolveFeatureTreeVisibility,
} from '@src/lib/kcl/featureTree'
import { enginelessExecutor } from '@src/lib/testHelpers'
import { buildTheWorldAndNoEngineConnection } from '@src/unitTestUtils'
import { featureTreeRoots } from '@src/lib/kcl/featureTree/rows'
import { assert, describe, expect, it, vi } from 'vitest'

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

function visibilityReader(...hidden: string[]) {
  return {
    isHidden: vi.fn((id: string) => hidden.includes(id)),
    getHideOperation: vi.fn(() => null),
  }
}

function sketchBlockArtifact(id: string, sourceRange: SourceRange): Artifact {
  return {
    type: 'sketchBlock',
    id,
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
  getHideOperation: NonNullable<FeatureTreeVisibilityState['getHideOperation']>
  targetArtifact: NonNullable<FeatureTreeVisibilityState['targetArtifact']>
} {
  expect(visibilityState.getHideOperation).toBeDefined()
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
      const reader = result.operations.featureTree
      assert(reader)
      expect(result.operations).not.toHaveProperty('map')
      const item = featureTreeRoots(reader).find(
        ({ row }) => row?.item.type === 'GroupBegin'
      )?.row?.item
      assert(item)

      const visibility = resolveFeatureTreeVisibility({
        item,
        reader,
        artifactGraph: result.artifactGraph,
      })
      expect(visibility.canToggleVisibility).toBe(true)
      expectHidden(visibility)
      expect(visibility.getHideOperation()).toMatchObject({
        type: 'StdLibCall',
        name: 'hide',
      })
    }
  })

  it('prefers the direct sketch ID and defers reading the hide call until show', () => {
    const source = range(0, 20)
    const reader = visibilityReader('path', 'sketch')
    const state = resolveFeatureTreeVisibility({
      item: sketchSolveOperation(source),
      reader,
      artifactGraph: toArtifactGraph([
        sketchBlockArtifact('sketch', source),
        pathArtifact('path', source),
      ]),
    })
    expectHidden(state)
    expect(reader.getHideOperation).not.toHaveBeenCalled()
    state.getHideOperation()
    expect(reader.getHideOperation).toHaveBeenCalledWith('sketch')
  })

  it('uses the first hidden sibling but keeps the sketch as the edit target', () => {
    const source = range(0, 20)
    const reader = visibilityReader('first', 'second')
    const sketch = sketchBlockArtifact('sketch', source)
    const state = resolveFeatureTreeVisibility({
      item: sketchSolveOperation(source),
      reader,
      artifactGraph: toArtifactGraph([
        sketch,
        pathArtifact('first', source),
        pathArtifact('second', source),
      ]),
    })
    expectHidden(state)
    expect(state.targetArtifact).toBe(sketch)
    state.getHideOperation()
    expect(reader.getHideOperation).toHaveBeenCalledWith('first')
  })

  it('disables sketch visibility without a sketchBlock artifact', () => {
    expect(
      resolveFeatureTreeVisibility({
        item: sketchSolveOperation(range(0, 20)),
        reader: visibilityReader(),
        artifactGraph: new Map(),
      }).canToggleVisibility
    ).toBe(false)
  })

  it('looks up a helix by its own artifact ID', () => {
    const source = range(0, 20)
    const reader = visibilityReader('helix')
    const state = resolveFeatureTreeVisibility({
      item: helixOperation(source),
      reader,
      artifactGraph: toArtifactGraph([helixArtifact('helix', source)]),
    })
    expectHidden(state)
    state.getHideOperation()
    expect(reader.getHideOperation).toHaveBeenCalledWith('helix')
  })

  it('leaves unrelated sketches visible', () => {
    const source = range(0, 20)
    const state = resolveFeatureTreeVisibility({
      item: sketchSolveOperation(source),
      reader: visibilityReader('other'),
      artifactGraph: toArtifactGraph([sketchBlockArtifact('sketch', source)]),
    })
    expect(state.canToggleVisibility).toBe(true)
    expect(state.getHideOperation).toBeUndefined()
  })
})
