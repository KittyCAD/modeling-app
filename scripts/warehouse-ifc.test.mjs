import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { warehouseIfc } from './warehouse-ifc.mjs'

const model = JSON.parse(
  await readFile(
    new URL('../src/lib/playground/warehouse/building.json', import.meta.url),
    'utf8'
  )
)

test('every KCL member appears in the ground floor with a typed product, material and quantities', () => {
  const text = warehouseIfc(model)
  assert.match(text, /FILE_SCHEMA\(\('IFC4'\)\)/)
  assert.ok(text.includes('IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.)'))
  assert.ok(!text.includes('IFCBUILDINGELEMENTPROXY'))
  const members = new Map()
  const categories = new Map()
  const ids = new Set()
  const relations = new Map()
  for (const line of text.split('\n')) {
    const entity = /^(#\d+)=(IFC\w+)\('([0-3][\w$]{21})',/.exec(line)
    if (!entity) {
      continue
    }
    const [, ref, type, guid] = entity
    assert.ok(!ids.has(guid))
    ids.add(guid)
    const tag = /,'([a-zA-Z]+-\d+)',/.exec(line)?.[1]
    if (tag) {
      members.set(tag, ref)
      categories.set(tag, type)
    }
    if (type.startsWith('IFCREL')) {
      const list = /\((#\d+(?:,#\d+)*)\)/.exec(line)?.[1]
      if (list) {
        relations.set(type, [
          ...(relations.get(type) ?? []),
          ...list.split(','),
        ])
      }
    }
  }
  const tags = model.families.flatMap(({ id, elements }) =>
    elements.map((_, i) => `${id}-${i + 1}`)
  )
  assert.deepEqual([...members.keys()], tags)
  assert.equal(categories.get('footing-14'), 'IFCFOOTING')
  assert.equal(categories.get('trussWeb-1'), 'IFCMEMBER')
  assert.equal(categories.get('dockDoor-1'), 'IFCDOOR')
  assert.equal(categories.get('officeWall-1'), 'IFCWALL')
  assert.equal(categories.get('officeGlass-1'), 'IFCWINDOW')
  assert.equal(categories.get('officeRoof-1'), 'IFCSLAB')
  assert.equal(categories.get('packTop-1'), 'IFCPLATE')
  assert.equal(categories.get('deliveryTape-1'), 'IFCCOVERING')
  for (let i = 1; i <= 12; i++) {
    assert.equal(categories.get(`portalTape-${i}`), 'IFCCOVERING')
  }
  for (const rel of [
    'IFCRELCONTAINEDINSPATIALSTRUCTURE',
    'IFCRELASSOCIATESMATERIAL',
    'IFCRELDEFINESBYPROPERTIES',
  ]) {
    assert.deepEqual(relations.get(rel)?.sort(), [...members.values()].sort())
  }
})

test('moving a member or adding another family preserves the member identity', () => {
  const guid = (text) => text.match(/IFCFOOTING\('([^']+)'/)?.[1]
  const before = warehouseIfc(model)
  const edited = structuredClone(model)
  edited.families.find((f) => f.id === 'footing').elements[0][0] = 4.75
  edited.families.unshift({
    id: 'fixture',
    material: "client's steel",
    elements: [[0, 0, 1, 1, 2, 3, 0, 0, 0]],
  })
  const after = warehouseIfc(edited)
  assert.ok(guid(before))
  assert.equal(guid(after), guid(before))
  assert.ok(after.includes("IFCMATERIAL('client''s steel'"))
  assert.ok(after.includes('IFCBUILDINGELEMENTPROXY'))
  assert.ok(after.includes('IFCCARTESIANPOINT((4.75,0.,-1.8))'))
})

test('refuses ambiguous units and invalid geometry', () => {
  assert.throws(() => warehouseIfc({ ...model, units: 'mm' }), /metres/)
  const edited = structuredClone(model)
  edited.families[0].elements[0][3] = 0
  assert.throws(() => warehouseIfc(edited), /dimensions/)
})
