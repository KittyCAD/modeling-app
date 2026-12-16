import { batch, computed, signal } from '@preact/signals-core'
import * as Schema from 'effect/Schema'
import { LayoutType, type Layout as LegacyLayout } from '@src/lib/layout/types'
import type { WorkspaceFileRule } from '@src/lib/workspaces/matching'
import type { AreaContribution } from '@src/lib/workspaces/registry/contract'
import type { TabBinding } from '@src/lib/workspaces/scope'

// A reserved placement has no mounted contribution or resource binding.
export const emptyId = 'workspace.empty'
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
const leaf = Schema.Struct({ ...area.fields, collapsed: Schema.Boolean })
export type LayoutLeaf = typeof leaf.Type
/** Weights stay paired with every child, including collapsed Areas. */
export type Layout =
  | LayoutLeaf
  | {
      kind: 'split'
      id: string
      direction: 'horizontal' | 'vertical'
      sizes: readonly number[]
      children: readonly Layout[]
    }
export const layoutSchema: Schema.Schema<Layout> = Schema.suspend(() =>
  Schema.Union(
    leaf,
    Schema.Struct({
      kind: Schema.Literal('split'),
      id,
      sizes,
      direction: Schema.Literal('horizontal', 'vertical'),
      children: Schema.Array(layoutSchema),
    })
  )
)

type V1Node =
  | typeof area.Type
  | {
      readonly kind: 'split'
      readonly id: string
      readonly sizes: readonly number[]
      readonly children: readonly V1Node[]
    }
  | {
      readonly kind: 'panes'
      readonly id: string
      readonly sizes: readonly number[]
      readonly children: readonly V1Node[]
      readonly open: readonly string[]
    }
const v1Node: Schema.Schema<V1Node> = Schema.suspend(() =>
  Schema.Union(
    area,
    Schema.Struct({
      kind: Schema.Literal('split'),
      id,
      sizes,
      children: Schema.Array(v1Node),
    }),
    Schema.Struct({
      kind: Schema.Literal('panes'),
      id,
      sizes,
      children: Schema.Array(v1Node),
      open: Schema.Array(id),
    })
  )
)
const metadata = { defaultVersion: Schema.Int, workspace: id }
const document = Schema.Union(
  Schema.Struct({ ...metadata, version: Schema.Literal(1), root: v1Node }),
  Schema.Struct({
    ...metadata,
    version: Schema.Literal(2, 3),
    root: layoutSchema,
  })
)
type Bindings = readonly Pick<AreaContribution, 'id' | 'scope'>[]
function knownAreas(layout: Layout, areas?: Bindings): boolean {
  return layout.kind === 'area'
    ? layout.areaId === emptyId ||
        !areas ||
        areas.some((a) => a.id === layout.areaId && a.scope === layout.scope)
    : layout.children.every((c) => knownAreas(c, areas))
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
function migrateV6(layout: LegacyLayout): V1Node {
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
/** Only v1 indexed sizes by the order in which panes were opened. */
function migrateV1(
  layout: Layout,
  saved: V1Node,
  collapsed = false
): Layout | undefined {
  if (layout.id !== saved.id) return
  if (layout.kind === 'area') {
    if (
      saved.kind === 'split' &&
      saved.id === 'feature-tree' &&
      saved.children.length === 2 &&
      saved.children[1].kind === 'area' &&
      saved.children[1].areaId === 'bodies'
    )
      saved = saved.children[0]
    if (
      saved.kind !== 'area' ||
      saved.scope !== layout.scope ||
      (formerIds[saved.areaId] ?? saved.areaId) !== layout.areaId
    )
      return
    return { ...layout, collapsed }
  }
  if (saved.kind === 'area' || layout.children.length !== saved.children.length)
    return
  const open =
    saved.kind === 'panes' ? saved.open : saved.children.map((c) => c.id)
  if (
    new Set(open).size !== open.length ||
    open.length !== saved.sizes.length ||
    !open.every((id) => layout.children.some((c) => c.id === id)) ||
    (open.length && !saved.sizes.some((n) => n > 0))
  )
    return
  const children: Layout[] = []
  const weights: number[] = []
  for (const [i, child] of layout.children.entries()) {
    const index = open.indexOf(child.id)
    const next = migrateV1(child, saved.children[i], index < 0)
    if (!next) return
    children.push(next)
    weights.push(saved.sizes[index] ?? layout.sizes[i])
  }
  return { ...layout, children, sizes: weights }
}

/** A saved tree owns its shape. Provider availability can change after parsing. */
export function validLayout(root: Layout, scope: Scope): boolean {
  const ids = new Set<string>()
  function visit(node: Layout): boolean {
    if (ids.has(node.id)) return false
    ids.add(node.id)
    if (node.kind === 'area' && node.areaId === emptyId)
      return node.scope === 'global' && !node.collapsed
    if (node.kind === 'area')
      return (
        node.scope === 'global' ||
        node.scope === scope ||
        (node.scope === 'project' && scope === 'file')
      )
    return (
      node.children.length > 0 &&
      node.sizes.length === node.children.length &&
      node.sizes.every((n) => Number.isFinite(n) && n >= 0) &&
      node.sizes.some((n) => n > 0) &&
      node.children.every(visit)
    )
  }
  return visit(root)
}
export type Arrangement = ReturnType<typeof createArrangement>
export function createArrangement(
  workspace: Workspace,
  legacy?: LegacyLayout,
  storage?: Pick<Storage, 'getItem' | 'setItem'>,
  areas?: Bindings | (() => Bindings),
  namespace?: string
) {
  const key =
    'zds.workspace.' +
    (namespace ? JSON.stringify([namespace, workspace.id]) : workspace.id)
  let layout = structuredClone(workspace.layout)
  const bindings = () => (typeof areas === 'function' ? areas() : areas)
  let writable = true
  try {
    storage ??= window.localStorage
    const raw = storage.getItem(key)
    if (raw !== null) {
      const parsed = Schema.decodeUnknownSync(document)(JSON.parse(raw))
      const candidate =
        parsed.version === 1 ? migrateV1(layout, parsed.root) : parsed.root
      if (
        parsed.workspace === workspace.id &&
        parsed.defaultVersion === workspace.defaultVersion &&
        candidate &&
        validLayout(candidate, workspace.defaultScope)
      )
        layout = candidate
      else writable = false
    } else if (legacy) layout = migrateV1(layout, migrateV6(legacy)) ?? layout
  } catch {
    writable = false
  }
  let saved = layout
  const current = signal(layout)
  const history = () => ({ undo: [] as Layout[], redo: [] as Layout[] })
  const committed = history()
  // A draft belongs to this Tab. Other Tabs only inherit the last submitted layout.
  const draft = signal<ReturnType<typeof history> & { initial: Layout }>()
  const arranging = computed(() => !!draft.value)
  function begin() {
    if (!draft.peek()) draft.value = { ...history(), initial: current.peek() }
  }
  function finish(submit: boolean) {
    const session = draft.peek()
    if (!session) return
    const next = current.peek()
    batch(() => {
      current.value = session.initial
      draft.value = undefined
      if (submit && next !== session.initial) set(next)
    })
  }
  const submit = () => finish(true)
  const cancel = () => finish(false)
  const problem = signal(
    writable
      ? undefined
      : 'This saved layout could not be read. Edits will stay in this Tab.'
  )
  function apply(next: Layout) {
    current.value = next
    if (draft.peek() || !writable || !storage) return
    const available = bindings()
    if (!knownAreas(next, available) || !knownAreas(saved, available)) {
      problem.value =
        'An Area is unavailable. The saved arrangement has been preserved.'
      return
    }
    try {
      storage.setItem(
        key,
        JSON.stringify({
          version: 3,
          workspace: workspace.id,
          defaultVersion: workspace.defaultVersion,
          root: next,
        })
      )
      saved = next
      problem.value = undefined
    } catch {
      problem.value = 'Could not save the layout. Edits will stay in this Tab.'
    }
  }
  function set(next: Layout) {
    const previous = current.peek()
    if (!validLayout(next, workspace.defaultScope)) return
    if (next === previous) {
      apply(next)
      return
    }
    const { undo, redo } = draft.peek() ?? committed
    undo.push(previous)
    if (undo.length > 50) undo.shift()
    redo.length = 0
    apply(next)
  }
  return {
    definition: workspace,
    get: () => current.value,
    set,
    arranging,
    begin,
    submit,
    cancel,
    problem,
    canUndo: () => {
      return (
        current.value !== undefined && !!(draft.value ?? committed).undo.length
      )
    },
    canRedo: () => {
      return (
        current.value !== undefined && !!(draft.value ?? committed).redo.length
      )
    },
    undo() {
      const { undo, redo } = draft.peek() ?? committed
      const prior = undo.pop()
      if (prior) {
        redo.push(current.peek())
        apply(prior)
      }
    },
    redo() {
      const { undo, redo } = draft.peek() ?? committed
      const next = redo.pop()
      if (next) {
        undo.push(current.peek())
        apply(next)
      }
    },
    reset: (definition: Workspace) => set(structuredClone(definition.layout)),
  }
}

export function leaves(root: Layout): LayoutLeaf[] {
  return root.kind === 'area' ? [root] : root.children.flatMap(leaves)
}

export function updateLayout(
  root: Layout,
  id: string,
  change: (node: Layout) => Layout
): Layout {
  if (root.id === id) return change(root)
  if (root.kind === 'area') return root
  return {
    ...root,
    children: root.children.map((child) => updateLayout(child, id, change)),
  }
}

export function revealArea(root: Layout, areaId: string): Layout {
  const matches = leaves(root).filter((child) => child.areaId === areaId)
  if (!matches.length || matches.some((child) => !child.collapsed)) return root
  return updateLayout(root, matches[0].id, () => ({
    ...matches[0],
    collapsed: false,
  }))
}
