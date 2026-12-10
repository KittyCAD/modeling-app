import { isArray } from '@src/lib/utils'
import { requireIfc } from '@src/lib/ifcSpike/validation'
export const kinds = [
  'Project',
  'Building',
  'Storey',
  'Assembly',
  'Pump',
  'Beam',
  'PipeSegment',
  'Valve',
  'Tank',
  'ElectricDistributionBoard',
] as const
export type Kind = (typeof kinds)[number]
export interface Item {
  id: string
  kind: Kind
  parent?: string
  name: string
  tag: string
  body?: string
  properties?: Record<string, string>
}
export function isItem(value: unknown): value is Item {
  if (!value || typeof value !== 'object') return false
  const n = value as Partial<Item>
  return (
    [n.id, n.name, n.tag].every(
      (v) => typeof v === 'string' && v.trim().length > 0
    ) &&
    !!n.kind &&
    kinds.includes(n.kind) &&
    (n.body === undefined || typeof n.body === 'string') &&
    (n.parent === undefined || typeof n.parent === 'string') &&
    (n.properties === undefined ||
      (!!n.properties &&
        typeof n.properties === 'object' &&
        !isArray(n.properties) &&
        Object.values(n.properties).every((v) => typeof v === 'string')))
  )
}
export type MeshData = { points: number[][]; triangles: number[][] }
export type Geometry = Map<string, MeshData>
export const isPart = (kind: Kind) =>
  [
    'Pump',
    'Beam',
    'PipeSegment',
    'Valve',
    'Tank',
    'ElectricDistributionBoard',
  ].includes(kind)
export const ifcClass = (kind: Kind) =>
  'Ifc' +
  ({ Assembly: 'ElementAssembly', Storey: 'BuildingStorey' }[
    kind as 'Assembly' | 'Storey'
  ] ?? kind)
export function canParent(parent: Kind, child: Kind) {
  if (child === 'Building') return parent === 'Project'
  if (child === 'Storey') return parent === 'Building'
  if (child === 'Assembly' || isPart(child))
    return ['Building', 'Storey', 'Assembly'].includes(parent)
  return false
}

export function ancestors(item: Item, items: Item[]) {
  const path: Item[] = []
  let current: Item | undefined = item
  while (current) {
    requireIfc(
      !path.some((a) => a.id === current?.id),
      'Assembly hierarchy contains a cycle.'
    )
    path.unshift(current)
    const parentId: string | undefined = current.parent
    current = items.find((a) => a.id === parentId)
  }
  return path
}

export function partsUnder(roots: readonly Item[], items: Item[]) {
  const ids = new Set(roots.map((root) => root.id))
  return items.filter(
    (item) =>
      item.body && ancestors(item, items).some((parent) => ids.has(parent.id))
  )
}

export function validateItems(items: Item[]) {
  requireIfc(items.every(isItem), 'Invalid model tree fields.')
  requireIfc(
    items.filter((n) => n.kind === 'Project').length === 1,
    'Add exactly one Project tag to this KCL file.'
  )
  const ids = new Set<string>()
  const bodies = new Set<string>()
  for (const n of items) {
    requireIfc(!ids.has(n.id), 'Duplicate IFC identity: ' + n.id)
    ids.add(n.id)
    const parent = items.find((p) => p.id === n.parent)
    requireIfc(
      n.kind === 'Project'
        ? n.parent === undefined
        : parent && canParent(parent.kind, n.kind),
      'Invalid parent on ' + n.tag
    )
    requireIfc(
      isPart(n.kind) === Boolean(n.body),
      'Only part tags must reference a KCL body: ' + n.tag
    )
    requireIfc(!n.body || !bodies.has(n.body), 'Body assigned twice: ' + n.body)
    if (n.body) bodies.add(n.body)
    ancestors(n, items)
  }
  return items
}

export function checkRoundTrip(source: Item[], reopened: Item[]) {
  requireIfc(source.length === reopened.length, 'IFC object count changed.')
  const signatures = (items: Item[], importing: boolean) =>
    items
      .map((item) => {
        const path = ancestors(item, items).map((i) => i.tag)
        const properties = { ...item.properties }
        if (importing) {
          requireIfc(
            properties.AssemblyPath === path.join(' / '),
            'Incorrect IFC assembly path for ' + item.tag
          )
          delete properties.AssemblyPath
        }
        return JSON.stringify([
          item.kind,
          item.name,
          path,
          Object.entries(properties).sort(),
          !!item.body,
        ])
      })
      .sort()
  const expected = signatures(source, false)
  const actual = signatures(reopened, true)
  requireIfc(
    !expected.some((v, i) => v !== actual[i]),
    'IFC tags, properties or hierarchy changed.'
  )
}
