import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cadFace, solidFaces } from './geometry.ts'

test('a rendered primitive resolves to its CAD face UUID', () => {
  const document = { meshes: [
    { primitives: [{}] },
    { primitives: [{}, { extras: { KITTYCAD: { faceIndex: 2 } } }] },
  ] }
  const boundary = { faces: [{}, {}, { extras: { KITTYCAD: { uuid: 'original-face' } } }] }

  assert.deepEqual(cadFace(document, boundary, 1, 1), { body: 1, face: 2, id: 'original-face' })
  assert.deepEqual(cadFace(document, undefined, 1, 1), { body: 1, face: 2, id: undefined })
  assert.equal(cadFace(document, boundary, 1, 0), undefined)
})

test('distinct solids sharing a mesh resolve through their own shells', () => {
  const solidFor = solidFaces({
    solids: [{ mesh: 0, shells: [[0, 1]] }, { mesh: 0, shells: [[1, -1]] }],
    shells: [{ faces: [[3, 1], [7, -1]] }, { faces: [[9, 1]] }],
  })

  assert.equal(solidFor({ body: 0, face: 7 }), 0)
  assert.equal(solidFor({ body: 0, face: 9 }), 1)
  assert.equal(solidFor({ body: 1, face: 9 }), undefined)
  assert.equal(solidFor({ body: 0, face: 8 }), undefined)
})
