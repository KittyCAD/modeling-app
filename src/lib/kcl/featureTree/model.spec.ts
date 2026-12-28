import { countedExecution } from '@src/lib/kcl/featureTree/testFixtures'
import type { Artifact } from '@src/lang/wasm'
import {
  buildFeatureTreeBodies,
  buildFeatureTreeModel,
} from '@src/lib/kcl/featureTree/model'
import { expect, it, vi } from 'vitest'

it('pairs read-only rows with their successful source and shows partial results after execution', () => {
  const longest = countedExecution(2)
  const input = {
    operations: countedExecution(1),
    failedOperations: [countedExecution(1), longest, countedExecution(2)],
    lastSuccessfulOperations: countedExecution(3),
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
    operations: longest,
    code: 'current code',
    readOnly: false,
  })
  expect(longest.featureTree.getRoots).not.toHaveBeenCalled()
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

it('batches visibility for pattern rows and prefers a direct hide over a source hide', () => {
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
  const body: Artifact = {
    type: 'compositeSolid',
    subType: 'subtract',
    id: 'body',
    solidIds: [],
    toolIds: [],
    patternIds: ['pattern'],
    consumed: false,
    codeRef: pattern.codeRef,
  }
  const graph = new Map<string, Artifact>([
    [body.id, body],
    [pattern.id, pattern],
  ])
  const hidden = new Set(['body', 'source', 'copy-2'])
  const reader = {
    getHiddenMask: vi.fn((ids: string[]) =>
      Uint8Array.from(ids, (id) => Number(hidden.has(id)))
    ),
    getHideOperation: vi.fn(),
  }
  const bodies = buildFeatureTreeBodies(graph, reader)
  expect(reader.getHiddenMask).toHaveBeenCalledExactlyOnceWith([
    'body',
    'source',
    'copy-1',
    'copy-2',
  ])
  expect(
    bodies.map(({ id, engineEntityId, patternIndex, hideId }) => [
      id,
      engineEntityId,
      patternIndex,
      hideId,
    ])
  ).toEqual([
    ['body', 'body', 0, 'body'],
    ['copy-1', 'copy-1', 1, undefined],
    ['copy-2', 'copy-2', 2, 'copy-2'],
  ])
  hidden.delete('body')
  expect(
    buildFeatureTreeBodies(graph, reader).map(({ hideId }) => hideId)
  ).toEqual(['source', undefined, 'copy-2'])
  expect(buildFeatureTreeBodies(graph).every(({ hideId }) => !hideId)).toBe(
    true
  )
  expect(reader.getHideOperation).not.toHaveBeenCalled()
})
