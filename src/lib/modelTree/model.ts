import { requireIfc } from '@src/lib/modelTree/validation'
import { isRecord } from '@src/lib/utils'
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
export function isKind(value: unknown): value is Kind {
  return kinds.some((kind) => kind === value)
}
function isItem(n: unknown): n is Item {
  if (!isRecord(n)) {
    return false
  }
  return (
    [n.id, n.name, n.tag].every(
      (v) => typeof v === 'string' && v.trim().length > 0
    ) &&
    isKind(n.kind) &&
    (n.body === undefined || typeof n.body === 'string') &&
    (n.parent === undefined || typeof n.parent === 'string') &&
    (n.properties === undefined ||
      (isRecord(n.properties) &&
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
const classNames: Partial<Record<Kind, string>> = {
  Assembly: 'ElementAssembly',
  Storey: 'BuildingStorey',
}
export const ifcClass = (kind: Kind) => `Ifc${classNames[kind] ?? kind}`
export function canParent(parent: Kind, child: Kind) {
  if (child === 'Building') {
    return parent === 'Project'
  }
  if (child === 'Storey') {
    return parent === 'Building'
  }
  if (child === 'Assembly' || isPart(child)) {
    return ['Building', 'Storey', 'Assembly'].includes(parent)
  }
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

export function projectOf(items: Item[]) {
  const projects = items.filter((n) => n.kind === 'Project')
  requireIfc(
    projects.length === 1,
    'Add exactly one Project tag to this KCL file.'
  )
  return projects[0]
}

export function validateItems(items: Item[]) {
  requireIfc(items.every(isItem), 'Invalid model tree fields.')
  projectOf(items)
  const ids = new Set<string>()
  const bodies = new Set<string>()
  for (const n of items) {
    requireIfc(!ids.has(n.id), `Duplicate IFC identity: ${n.id}`)
    ids.add(n.id)
    const parent = items.find((p) => p.id === n.parent)
    requireIfc(
      n.kind === 'Project'
        ? n.parent === undefined
        : parent && canParent(parent.kind, n.kind),
      `Invalid parent on ${n.tag}`
    )
    requireIfc(
      isPart(n.kind) === Boolean(n.body),
      `Only part tags must reference a KCL body: ${n.tag}`
    )
    requireIfc(!n.body || !bodies.has(n.body), `Body assigned twice: ${n.body}`)
    if (n.body) {
      bodies.add(n.body)
    }
    ancestors(n, items)
  }
  return items
}
