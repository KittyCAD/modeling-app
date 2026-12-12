import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cadFace } from './geometry.ts'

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
