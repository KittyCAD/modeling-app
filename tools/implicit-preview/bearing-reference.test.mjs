import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  getImportedPatternCopyBinding,
  getImportedPatternCopySource,
} from './bearing-reference.mjs'

const importRange = [130, 172, 0]
const componentPath = '/documents/assembly/component.kcl'

function pattern(name) {
  return {
    type: 'pattern',
    subType: 'circular',
    id: `${name}-pattern`,
    sourceId: `${name}-stock`,
    copyIds: [`${name}-copy1`, `${name}-copy2`],
    copyFaceIds: [`${name}-face`],
    copyEdgeIds: [],
    codeRef: { range: importRange },
  }
}

function solidArg(artifactId) {
  return { type: 'Solid', value: { artifactId } }
}

function call(source, sourceRange) {
  return {
    type: 'StdLibCall',
    name: 'patternCircular3d',
    sourceRange,
    unlabeledArg: { value: solidArg(source) },
    labeledArgs: { instances: { value: { type: 'Number', value: 3 } } },
  }
}

function scene(patterns, calls) {
  return {
    artifactGraph: new Map(patterns.map((p) => [p.id, p])),
    filenames: { 2: { type: 'Local', value: componentPath } },
    operations: {
      map: {
        0: [
          {
            type: 'ModuleInstance',
            moduleId: 2,
            sourceRange: importRange,
          },
        ],
        2: calls,
      },
    },
  }
}

test('joins separate patterns and indices from the same import range', () => {
  const a = pattern('a')
  const b = pattern('b')
  const c = pattern('c')
  const state = scene(
    [b, a, c],
    [
      call(c.sourceId, [200, 300, 2]),
      call(a.sourceId, [20, 50, 2]),
      call(b.sourceId, [100, 175, 2]),
    ]
  )
  assert.deepEqual(getImportedPatternCopySource('a-copy1', state), {
    bodyId: 'a-copy1',
    pattern: a,
    path: componentPath,
    index: 1,
    range: [20, 50, 2],
  })
  assert.deepEqual(getImportedPatternCopySource('b-copy2', state), {
    bodyId: 'b-copy2',
    pattern: b,
    path: componentPath,
    index: 2,
    range: [100, 175, 2],
  })
  assert.deepEqual(
    getImportedPatternCopySource('c-copy1', state)?.range,
    [200, 300, 2]
  )
  assert.equal(getImportedPatternCopySource('a-face', state), undefined)
})

test('requires reciprocal links when the Engine source is a region', () => {
  const a = pattern('a')
  const state = scene([a], [call('a-sweep', [20, 50, 2])])
  state.artifactGraph.set(a.sourceId, {
    type: 'path',
    id: a.sourceId,
    sweepId: 'a-sweep',
  })
  state.artifactGraph.set('a-sweep', {
    type: 'sweep',
    id: 'a-sweep',
    pathId: 'other-region',
  })
  assert.equal(getImportedPatternCopySource('a-copy1', state), undefined)
  state.artifactGraph.get('a-sweep').pathId = a.sourceId
  assert.equal(getImportedPatternCopySource('a-copy1', state)?.index, 1)
})

test('rejects duplicate owners, repeat calls and multiple input solids', () => {
  const a = pattern('a')
  const b = pattern('b')
  const op = call(a.sourceId, [20, 50, 2])
  const duplicate = scene([a, { ...b, copyIds: a.copyIds }], [op])
  const repeat = scene([a, b], [op, call(b.sourceId, op.sourceRange)])
  const multiple = scene(
    [a],
    [
      {
        ...op,
        unlabeledArg: {
          value: {
            type: 'Array',
            value: [solidArg(a.sourceId), solidArg(b.sourceId)],
          },
        },
      },
    ]
  )
  for (const state of [duplicate, repeat, multiple]) {
    assert.equal(getImportedPatternCopySource('a-copy1', state), undefined)
  }
})

test('uses a named terminal pattern and rejects anonymous or altered output', () => {
  const selected = { range: [20, 50, 2] }
  const terminal = {
    type: 'CallExpressionKw',
    start: 20,
    end: 50,
    callee: { name: { name: 'patternCircular3d' } },
  }
  const pipe = {
    type: 'PipeExpression',
    body: [{ type: 'CallExpressionKw' }, terminal],
  }
  const ast = {
    body: [
      {
        type: 'VariableDeclaration',
        declaration: { id: { name: 'part' }, init: pipe },
      },
    ],
  }
  assert.equal(getImportedPatternCopyBinding(ast, selected), 'part')
  assert.equal(
    getImportedPatternCopyBinding(
      {
        body: [{ type: 'ExpressionStatement', expression: pipe }],
      },
      selected
    ),
    undefined
  )
  pipe.body.push({
    type: 'CallExpressionKw',
    callee: { name: { name: 'appearance' } },
  })
  assert.equal(getImportedPatternCopyBinding(ast, selected), undefined)
})
