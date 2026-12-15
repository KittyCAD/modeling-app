import type { Operation } from '@rust/kcl-lib/bindings/Operation'
import type { Artifact } from '@src/lang/wasm'
import {
  buildFeatureTreeBodies,
  buildFeatureTreeModel,
} from '@src/lib/kcl/featureTree/model'
import { indexHideOperations } from '@src/lib/operations'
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
  const hide: Operation = {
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
    indexHideOperations({ map: { 0: [hide] } })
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
