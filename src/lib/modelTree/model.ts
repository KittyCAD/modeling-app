import {
  type PropertyValue,
  requireIfc,
  validateLabel,
} from '@src/lib/modelTree/validation'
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
  properties?: Record<string, PropertyValue>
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
        Object.values(n.properties).every(
          (v) =>
            typeof v === 'string' ||
            typeof v === 'boolean' ||
            Number.isFinite(v)
        )))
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

export function indexModel(items: Item[]) {
  const byId = new Map<string, Item>()
  const byParent = new Map<string, Item[]>()
  const storeyNames = new Set<string>()
  const duplicateStoreys = new Set<string>()
  for (const item of items) {
    validateLabel(item.name)
    if (item.kind === 'Assembly' || isPart(item.kind)) {
      validateLabel(item.tag, 'tag')
    }
    requireIfc(!byId.has(item.id), `Duplicate IFC identity: ${item.id}`)
    byId.set(item.id, item)
    if (item.parent) {
      const siblings = byParent.get(item.parent) ?? []
      siblings.push(item)
      byParent.set(item.parent, siblings)
    }
    if (item.kind === 'Storey') {
      if (storeyNames.has(item.name)) {
        duplicateStoreys.add(item.name)
      }
      storeyNames.add(item.name)
    }
  }
  const paths = new Map<Item, Item[]>()
  function ancestors(item: Item): Item[] {
    const cached = paths.get(item)
    if (cached) {
      return cached
    }
    const path: Item[] = []
    const seen = new Set<Item>()
    let current: Item | undefined = item
    while (current) {
      requireIfc(!seen.has(current), 'Assembly hierarchy contains a cycle.')
      seen.add(current)
      path.push(current)
      current = current.parent ? byId.get(current.parent) : undefined
    }
    path.reverse()
    paths.set(item, path)
    return path
  }
  function partsUnder(roots: readonly Item[]) {
    const ids = new Set(roots.map((root) => root.id))
    return items.filter(
      (item) =>
        item.body && ancestors(item).some((parent) => ids.has(parent.id))
    )
  }
  return {
    items,
    byId,
    children: (id: string) => byParent.get(id) ?? [],
    ancestors,
    partsUnder,
    duplicateStoreys,
  }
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
  const index = indexModel(items)
  const bodies = new Set<string>()
  for (const n of items) {
    const parent = n.parent && index.byId.get(n.parent)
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
    index.ancestors(n)
  }
  return items
}
