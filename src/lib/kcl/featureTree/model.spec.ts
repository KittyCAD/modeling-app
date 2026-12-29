import type { Operation } from '@rust/kcl-lib/bindings/Operation'
import {
  type HideOperation,
  indexHideOperations,
  onUnhide,
} from '@src/lib/operations'
import { type Artifact, assertParse, recast } from '@src/lang/wasm'
import * as modelingWorkflows from '@src/lang/modelingWorkflows'
import { enginelessExecutor } from '@src/lib/testHelpers'
import { buildTheWorldAndNoEngineConnection } from '@src/unitTestUtils'
import {
  buildFeatureTreeBodies,
  buildFeatureTreeModel,
} from '@src/lib/kcl/featureTree/model'
import { expect, it, onTestFinished, vi } from 'vitest'

function parameter(name: string): Operation {
  return {
    type: 'VariableDeclaration',
    name,
    value: { type: 'String', value: name },
    visibility: 'default',
    nodePath: { steps: [] },
    sourceRange: [0, 10, 0],
  }
}

it('uses live rows while building, partial rows on an execution failure, and the last successful source on a parse failure', () => {
  const live = parameter('live')
  const first = parameter('partial')
  const second = parameter('second')
  const completed = parameter('last good')
  const input = {
    operations: { map: { 0: [live] } },
    failedOperations: [
      { map: { 0: [first, second] } },
      { map: { 0: [first] } },
    ],
    lastSuccessfulOperations: { map: { 0: [completed] } },
    code: 'current code',
    lastSuccessfulCode: 'executed code',
    running: false,
    hasParseErrors: false,
    hasUnrenderedChanges: false,
  }

  expect(buildFeatureTreeModel({ ...input, running: true })).toEqual({
    operations: { map: { 0: [live] } },
    code: 'current code',
    readOnly: false,
  })
  expect(buildFeatureTreeModel(input)).toEqual({
    operations: { map: { 0: [first, second] } },
    code: 'current code',
    readOnly: false,
  })
  expect(buildFeatureTreeModel({ ...input, hasParseErrors: true })).toEqual({
    operations: { map: { 0: [completed] } },
    code: 'executed code',
    readOnly: true,
  })
  expect(
    buildFeatureTreeModel({
      ...input,
      failedOperations: [],
      hasUnrenderedChanges: true,
    })
  ).toEqual({
    operations: { map: { 0: [live] } },
    code: 'executed code',
    readOnly: true,
  })
})

it('identifies and hides individual pattern copies without hiding their siblings', () => {
  const pattern: Artifact = {
    type: 'pattern',
    id: 'pattern',
    subType: 'linear',
    sourceId: 'source',
    copyIds: ['copy-1', 'copy-2'],
    copyFaceIds: [],
    copyEdgeIds: [],
    codeRef: { range: [0, 10, 0], pathToNode: [], nodePath: { steps: [] } },
  }
  const hide: HideOperation = {
    type: 'StdLibCall',
    name: 'hide',
    unlabeledArg: {
      value: { type: 'ImportedGeometry', artifact_id: 'copy-2' },
      sourceRange: [0, 10, 0],
    },
    labeledArgs: {},
    nodePath: { steps: [] },
    sourceRange: [0, 10, 0],
    isError: false,
  }
  const bodies = buildFeatureTreeBodies(
    new Map([[pattern.id, pattern]]),
    new Map([['copy-2', hide]])
  )
  expect(
    bodies.map(({ id, engineEntityId, patternIndex, hideOperation }) => [
      id,
      engineEntityId,
      patternIndex,
      hideOperation,
    ])
  ).toEqual([
    ['copy-1', 'copy-1', 1, undefined],
    ['copy-2', 'copy-2', 2, hide],
  ])
})

it.each([
  [1, 'rack[2], rack[1]', 'hide([rack[1]])'],
  [0, 'rack[2], rack[1]', 'hide([rack[2]])'],
  [0, 'rack[1]', ''],
] as const)(
  'shows only pattern row %i from hide([%s])',
  async (index, entries, expected) => {
    const { instance, rustContext, kclManager } =
      await buildTheWorldAndNoEngineConnection()
    const code = `@settings(defaultLengthUnit = mm, kclVersion = 3.0)
base = sketch(on = XY) {
  edge = circle(center = [0mm, 0mm], start = [2mm, 0mm])
}
profile = region(point = [0mm, 0mm], sketch = base)
pin = extrude(profile, length = 8mm)
rack = patternLinear3d(pin, instances = 3, distance = 14mm, axis = X, useOriginal = true)
`
    const ast = assertParse(code + `hide([${entries}])`, instance)
    const { operations, artifactGraph } = await enginelessExecutor(
      ast,
      rustContext
    )
    const pattern = [...artifactGraph.values()].find(
      (a) => a.type === 'pattern'
    )
    if (!pattern) throw new Error('Missing pattern')
    const hidden = indexHideOperations(operations)
    // Mock execution records the hidden IDs but leaves copyIds empty.
    // The pattern lists its copies in the opposite order to this hide call.
    const copyIds = [...hidden.keys()].reverse()
    const row = buildFeatureTreeBodies(
      new Map([[pattern.id, { ...pattern, copyIds }]]),
      hidden
    )[index]
    if (!row.hideOperation) throw new Error('Missing hidden copy')
    kclManager.ast = ast
    const update = vi
      .spyOn(modelingWorkflows, 'updateModelingState')
      .mockResolvedValue()
    onTestFinished(() => update.mockRestore())

    const error = await onUnhide({
      targetArtifact: row.artifact,
      engineEntityId: row.engineEntityId,
      hideOperation: row.hideOperation,
      kclManager,
    })
    if (error) throw error

    expect(update).toHaveBeenCalledOnce()
    expect(recast(update.mock.calls[0][0], instance)).toBe(
      recast(assertParse(code + expected, instance), instance)
    )
  }
)
