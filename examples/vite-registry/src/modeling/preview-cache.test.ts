import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { FileResource } from '../file-system/contract.ts'
import { createPreviewCache } from './preview-cache.ts'

function file(name: string): FileResource {
  return {
    id: name, kind: 'file', name, path: [name],
    fs: { async list() { return [] }, async read() { return new Uint8Array() } },
  }
}

test('preview lookup keeps folder backings distinct and evicts the least recently viewed model', () => {
  const a = file('main.kcl')
  const b = file('main.kcl')
  const c = file('other.kcl')
  const previews = createPreviewCache(10, 2)
  previews.set(a, { source: 'first', bytes: new ArrayBuffer(4) })
  previews.set(b, { source: 'second', bytes: new ArrayBuffer(4) })

  assert.equal(previews.get(a)?.source, 'first')
  previews.set(c, { source: 'third', bytes: new ArrayBuffer(4) })
  assert.equal(previews.get(b), undefined)
  assert.equal(previews.get(a)?.source, 'first')
  previews.set(a, { source: 'large', bytes: new ArrayBuffer(11) })
  assert.equal(previews.get(a), undefined)
  assert.equal(previews.get(c)?.source, 'third')
})
