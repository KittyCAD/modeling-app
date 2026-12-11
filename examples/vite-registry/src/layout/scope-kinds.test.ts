import assert from 'node:assert/strict'
import { test } from 'node:test'
import { contribute, contract, factory } from '../core/architecture.ts'
import { createRegistry } from '../core/registry.ts'
import { builtInScopes, resolveAreaBinding, sameBinding, scopeKinds } from './contract.ts'
import type { AreaBinding, ScopeKind } from './contract.ts'
import { starterWorkspace } from './model.ts'

test('an extension can contribute a scope and an area can pin its resolved binding', () => {
  const global = starterWorkspace('home', 'Homebase')
  const workspace = starterWorkspace('other', 'Other workspace')
  const review = {
    id: 'review',
    label: 'Review',
    resolve: (workspace) => workspace.id === 'home'
      ? { scope: 'extension', kind: 'review', key: 'r1', name: 'Review 1', value: { revision: 1 } }
      : undefined,
  } satisfies ScopeKind
  const registry = createRegistry(contract({ scopeKinds }), [factory({
    create() {
      return { exports: undefined, items: [...builtInScopes, review].map((kind) => contribute(scopeKinds, kind)) }
    },
  })])
  try {
    const kinds = registry.read(scopeKinds)
    const definition = kinds.get('review')
    const pin = resolveAreaBinding(definition, global, global)
    assert.deepEqual(pin, { scope: 'extension', kind: 'review', key: 'r1', name: 'Review 1', value: { revision: 1 } })
    assert.equal(resolveAreaBinding(definition, workspace, global), undefined)
    assert.equal(resolveAreaBinding(definition, workspace, global, pin), pin)
    assert.equal(resolveAreaBinding(kinds.get('file'), workspace, global, pin), undefined)
  } finally {
    registry.dispose()
  }
})

test('a pin remains distinct when a file at the same path comes from a different backing', () => {
  const backing = { async list() { return [] }, async read() { return new Uint8Array() } }
  const original = { scope: 'file', resource: {
    kind: 'file', id: 'bracket/main.kcl', name: 'main.kcl', path: ['main.kcl'], fs: backing,
  } } satisfies AreaBinding
  assert.equal(sameBinding(original, { ...original, resource: { ...original.resource } }), true)
  assert.equal(sameBinding(original, { ...original, resource: { ...original.resource, fs: { ...backing } } }), false)
})
