import type { Operation } from '@rust/kcl-lib/bindings/Operation'
import type { HideOperation } from '@src/lib/operations'
import type { Artifact } from '@src/lang/wasm'
import {
  buildFeatureTreeBodies,
  buildFeatureTreeModel,
} from '@src/lib/kcl/featureTree/model'
import { expect, it } from 'vitest'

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

it('pairs read-only rows with their successful source and shows partial results after execution', () => {
  const current = parameter('current')
  const first = parameter('partial')
  const second = parameter('second')
  const completed = parameter('last good')
  const input = {
    operations: { map: { 0: [current] } },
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

  expect(buildFeatureTreeModel({ ...input, failedOperations: [] })).toEqual({
    operations: input.operations,
    code: 'current code',
    readOnly: false,
  })
  expect(buildFeatureTreeModel(input)).toEqual({
    operations: { map: { 0: [first, second] } },
    code: 'current code',
    readOnly: false,
  })
  for (const state of [
    { running: true },
    { hasParseErrors: true },
    { hasUnrenderedChanges: true },
  ]) {
    const model = buildFeatureTreeModel({ ...input, ...state })
    expect(model.operations).toBe(input.lastSuccessfulOperations)
    expect(model.code).toBe('executed code')
    expect(model.readOnly).toBe(true)
  }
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
