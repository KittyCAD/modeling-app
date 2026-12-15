import * as Schema from 'effect/Schema'
import { LayoutType, type Layout as LegacyLayout } from '@src/lib/layout/types'
import type { WorkspaceFileRule } from '@src/lib/workspaces/matching'
import type { CustomIconName } from '@src/components/CustomIcon'
import type { AreaContribution } from '@src/lib/workspaces/registry/contract'
import type { TabBinding } from '@src/lib/workspaces/scope'

type Scope = TabBinding['scope']
export interface Workspace {
  id: string
  label: string
  icon?: CustomIconName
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

/** Presets supply presentation. Only the tree of bindings and mutable geometry is saved. */
export type Layout =
  | LayoutLeaf
  | {
      kind: 'split'
      id: string
      direction: 'horizontal' | 'vertical'
      sizes: number[]
      children: Layout[]
    }
  | {
      kind: 'panes'
      id: string
      side: 'left' | 'right'
      sizes: number[]
      open: string[]
      children: LayoutLeaf[]
    }
type LayoutLeaf = typeof area.Type & { label: string; icon: CustomIconName }
type Bindings = readonly Pick<AreaContribution, 'id' | 'scope'>[]
function knownAreas(layout: Layout, areas?: Bindings): boolean {
  return layout.kind === 'area'
    ? !areas ||
        areas.some((a) => a.id === layout.areaId && a.scope === layout.scope)
    : layout.children.every((c) => knownAreas(c, areas))
}
function snapshot(layout: Layout): Node {
  if (layout.kind === 'area')
    return {
      kind: 'area',
      id: layout.id,
      areaId: layout.areaId,
      scope: layout.scope,
    }
  const base = {
    id: layout.id,
    sizes: layout.sizes,
    children: layout.children.map(snapshot),
  }
  return layout.kind === 'split'
    ? { ...base, kind: 'split' }
    : { ...base, kind: 'panes', open: layout.open }
}
const formerIds: Record<string, string> = {
  modeling: 'kcl.modeling',
  codeEditor: 'editors.code',
  featureTree: 'kcl.feature-tree',
  namedViews: 'kcl.named-views',
  variables: 'kcl.variables',
  logs: 'kcl.logs',
  debug: 'kcl.debug',
}
function migrateV6(layout: LegacyLayout): Node {
  if (layout.type === LayoutType.Simple)
    return {
      kind: 'area',
      id: layout.id,
      areaId: layout.areaType,
      scope:
        layout.areaType === 'files' || layout.areaType === 'ttc'
          ? 'project'
          : 'file',
    }
  const base = {
    id: layout.id,
    sizes: layout.sizes,
    children: layout.children.map(migrateV6),
  }
  return layout.type === LayoutType.Splits
    ? { ...base, kind: 'split' }
    : {
        ...base,
        kind: 'panes',
        open: layout.activeIndices.map((i) => layout.children[i].id),
      }
}
// Older presets split Feature Tree into operations and an unimplemented Bodies placeholder.
function restore(layout: Layout, saved: Node): boolean {
  if (layout.id !== saved.id) return false
  if (layout.kind === 'area') {
    if (
      saved.kind === 'split' &&
      saved.id === 'feature-tree' &&
      saved.children.length === 2 &&
      saved.children[1].kind === 'area' &&
      saved.children[1].areaId === 'bodies' &&
      saved.children[0].kind === 'area'
    )
      saved = saved.children[0]
    return (
      saved.kind === 'area' &&
      layout.scope === saved.scope &&
      (formerIds[saved.areaId] ?? saved.areaId) === layout.areaId
    )
  }
  if (
    saved.kind === 'area' ||
    layout.kind !== saved.kind ||
    layout.children.length !== saved.children.length
  )
    return false
  if (!layout.children.every((c, i) => restore(c, saved.children[i])))
    return false
  if (layout.kind === 'panes' && saved.kind === 'panes') {
    if (
      new Set(saved.open).size !== saved.open.length ||
      !saved.open.every((id) => layout.children.some((c) => c.id === id))
    )
      return false
    layout.open = [...saved.open]
  }
  if (
    saved.sizes.length !==
    (layout.kind === 'panes' ? layout.open.length : layout.children.length)
  )
    return false
  if (saved.sizes.length && !saved.sizes.some((size) => size > 0)) return false
  layout.sizes = [...saved.sizes]
  return true
}
export function createArrangement(
  workspace: Workspace,
  legacy?: LegacyLayout,
  storage?: Pick<Storage, 'getItem' | 'setItem'>,
  areas?: Bindings
) {
  const key = 'zds.workspace.' + workspace.id
  let layout = structuredClone(workspace.layout)
  let writable = knownAreas(layout, areas)
  try {
    storage ??= window.localStorage
    const raw = storage.getItem(key)
    const candidate = structuredClone(layout)
    if (raw !== null) {
      const parsed = Schema.decodeUnknownSync(document)(JSON.parse(raw))
      if (
        parsed.workspace === workspace.id &&
        parsed.defaultVersion === workspace.defaultVersion &&
        restore(candidate, parsed.root)
      )
        layout = candidate
      else writable = false
    } else if (legacy && restore(candidate, migrateV6(legacy)))
      layout = candidate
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
            root: snapshot(next),
          })
        )
      } catch {
        writable = false
      }
    },
  }
}
export function togglePane(
  root: Layout,
  id: string,
  single: boolean,
  forceOpen = false
): Layout {
  if (root.kind === 'area') return root
  if (root.kind === 'split')
    return {
      ...root,
      children: root.children.map((child) =>
        togglePane(child, id, single, forceOpen)
      ),
    }
  if (!root.children.some((child) => child.id === id)) return root
  const expanded = root.open.includes(id)
  if (expanded && forceOpen) return root
  const open = expanded
    ? root.open.filter((key) => key !== id)
    : single
      ? [id]
      : [...root.open, id]
  const weights = open.map(
    (key) => root.sizes[root.open.indexOf(key)] ?? 100 / (root.open.length || 1)
  )
  const total = weights.reduce((a, b) => a + b, 0)
  return {
    ...root,
    open,
    sizes: weights.map((n) => (total ? (100 * n) / total : 100 / open.length)),
  }
}
