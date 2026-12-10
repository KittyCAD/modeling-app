import { describe, expect, it } from 'vitest'
import {
  ancestors,
  checkRoundTrip,
  partsUnder,
  validateItems,
  type Item,
} from '@src/lib/ifcSpike/model'

const items: Item[] = [
  { id: 'p', kind: 'Project', name: 'Plant', tag: 'P' },
  { id: 'b', parent: 'p', kind: 'Building', name: 'Hall', tag: 'H' },
  { id: 'a', parent: 'b', kind: 'Assembly', name: 'Skid', tag: 'S' },
  { id: 'd', parent: 'a', kind: 'Assembly', name: 'Equipment', tag: 'EQ' },
  {
    id: 'm',
    parent: 'd',
    kind: 'Pump',
    name: 'Duty pump',
    tag: 'M1',
    body: 'solid-id',
  },
]
describe('model hierarchy', () => {
  it('selects the descendant solid once across overlapping rows', () => {
    expect(partsUnder([items[2], items[3], items[4]], items)).toEqual([
      items[4],
    ])
  })
  it('rejects cycles', () => {
    expect(() =>
      validateItems(
        items.map((i) => (i.id === 'a' ? { ...i, parent: 'd' } : i))
      )
    ).toThrow(/cycle/)
  })
  it('compares stored IFC paths with the actual reopened relationships', () => {
    const reopened = items.map((i) => ({
      ...i,
      properties: {
        AssemblyPath: ancestors(i, items)
          .map((i) => i.tag)
          .join(' / '),
      },
    }))
    expect(() => checkRoundTrip(items, reopened)).not.toThrow()
    expect(() =>
      checkRoundTrip(
        items,
        reopened.map((i) => (i.id === 'm' ? { ...i, parent: 'a' } : i))
      )
    ).toThrow(/path/)
  })
})
