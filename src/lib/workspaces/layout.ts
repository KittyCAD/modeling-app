import * as Schema from 'effect/Schema'
import { LayoutType, type Layout } from '@src/lib/layout/types'
import type { WorkspaceFileRule } from '@src/lib/workspaces/matching'
import { builtInAreas } from '@src/lib/workspaces/registry/areas'
import type { AreaContribution } from '@src/lib/workspaces/registry/contract'
import type { TabBinding } from '@src/lib/workspaces/scope'

type Scope = TabBinding['scope']
export interface Workspace {
  id: string
  label: string
  defaultScope: Scope
  fileRules?: readonly (typeof WorkspaceFileRule.Type)[]
  layout: Layout
  defaultVersion: number
}

const id = Schema.NonEmptyTrimmedString
const sizes = Schema.Array(
  Schema.Number.pipe(Schema.finite(), Schema.nonNegative())
)
const area = Schema.Struct({
  kind: Schema.Literal('area'),
  id,
  areaId: id,
  scope: Schema.Literal('global', 'project', 'file'),
})
type Node =
  | typeof area.Type
  | {
      readonly kind: 'split'
      readonly id: string
      readonly sizes: readonly number[]
      readonly children: readonly Node[]
    }
  | {
      readonly kind: 'panes'
      readonly id: string
      readonly sizes: readonly number[]
      readonly children: readonly Node[]
      readonly open: readonly string[]
    }
const node: Schema.Schema<Node> = Schema.suspend(() =>
  Schema.Union(
    area,
    Schema.Struct({
      kind: Schema.Literal('split'),
      id,
      sizes,
      children: Schema.Array(node),
    }),
    Schema.Struct({
      kind: Schema.Literal('panes'),
      id,
      sizes,
      children: Schema.Array(node),
      open: Schema.Array(id),
    })
  )
)
const document = Schema.Struct({
  version: Schema.Literal(1),
  defaultVersion: Schema.Int,
  workspace: id,
  root: node,
})

/** Only placement and bindings persist. Controls and presentation come from the current definition. */
type Bindings = readonly Pick<AreaContribution, 'id' | 'scope'>[]
function scopeFor(areaId: string, areas: Bindings) {
  return areas.find((area) => area.id === areaId)?.scope
}
function arrangement(layout: Layout, areas: Bindings): Node {
  if (layout.type === LayoutType.Simple) {
    const scope = scopeFor(layout.areaType, areas)
    return {
      kind: 'area',
      id: layout.id,
      areaId: layout.areaType,
      scope: scope ?? 'file',
    }
  }
  const children = layout.children.map((child) => arrangement(child, areas))
  const common = { id: layout.id, sizes: layout.sizes, children }
  return layout.type === LayoutType.Splits
    ? { ...common, kind: 'split' }
    : {
        ...common,
        kind: 'panes',
        open: layout.activeIndices.map((i) => children[i].id),
      }
}

function restore(layout: Layout, saved: Node, areas: Bindings): Layout | Error {
  if (layout.id !== saved.id) return new Error('Unexpected layout node')
  if (layout.type === LayoutType.Simple) {
    if (
      saved.kind !== 'area' ||
      saved.areaId !== layout.areaType ||
      saved.scope !== scopeFor(layout.areaType, areas)
    )
      return new Error('Unknown Area binding')
    return layout
  }
  if (saved.kind === 'area' || saved.children.length !== layout.children.length)
    return new Error('Unexpected children')
  for (const [i, child] of layout.children.entries()) {
    const restored = restore(child, saved.children[i], areas)
    if (restored instanceof Error) return restored
  }
  if (layout.type === LayoutType.Panes) {
    if (saved.kind !== 'panes' || !saved.open)
      return new Error('Expected Panes')
    const indices = saved.open.map((id) =>
      layout.children.findIndex((child) => child.id === id)
    )
    if (
      indices.includes(-1) ||
      new Set(indices).size !== indices.length ||
      indices.length !== saved.sizes.length
    )
      return new Error('Invalid open Panes')
    layout.activeIndices = indices
  } else if (
    saved.kind !== 'split' ||
    saved.sizes.length !== layout.children.length
  )
    return new Error('Invalid Split')
  layout.sizes = [...saved.sizes]
  return layout
}
// The settings parser has already applied the legacy migrations through v6.
// The first Workspace schema replaces pane indices with stable child IDs.
function migrateV6(
  workspace: Workspace,
  layout: Layout,
  areas: Bindings
): typeof document.Type {
  return {
    version: 1,
    workspace: workspace.id,
    defaultVersion: workspace.defaultVersion,
    root: arrangement(layout, areas),
  }
}
function knownAreas(layout: Layout, areas: Bindings): boolean {
  return layout.type === LayoutType.Simple
    ? !!scopeFor(layout.areaType, areas)
    : layout.children.every((child) => knownAreas(child, areas))
}

export function createArrangement(
  workspace: Workspace,
  legacy?: Layout,
  storage?: Pick<Storage, 'getItem' | 'setItem'>,
  areas: Bindings = builtInAreas
) {
  const key = 'zds.workspace.' + workspace.id
  let layout = structuredClone(workspace.layout)
  let writable = knownAreas(workspace.layout, areas)
  try {
    storage ??= window.localStorage
    const raw = storage.getItem(key)
    if (raw !== null) {
      const parsed = Schema.decodeUnknownSync(document)(JSON.parse(raw))
      const restored = restore(
        structuredClone(workspace.layout),
        parsed.root,
        areas
      )
      if (
        parsed.workspace !== workspace.id ||
        parsed.defaultVersion !== workspace.defaultVersion ||
        restored instanceof Error
      )
        writable = false
      else layout = restored
    } else if (legacy) {
      const restored = restore(
        structuredClone(workspace.layout),
        migrateV6(workspace, legacy, areas).root,
        areas
      )
      if (!(restored instanceof Error)) layout = restored
    }
  } catch {
    writable = false
  }
  return {
    get: () => layout,
    set(next: Layout) {
      layout = next
      if (!writable || !storage || !knownAreas(next, areas)) return
      try {
        storage.setItem(
          key,
          JSON.stringify({
            version: 1,
            workspace: workspace.id,
            defaultVersion: workspace.defaultVersion,
            root: arrangement(next, areas),
          })
        )
      } catch {
        writable = false
      }
    },
  }
}
