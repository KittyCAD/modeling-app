import { createFileLocks } from '@src/lib/workspaces/fileLocks'
import { AreaScope, type WorkspaceScope } from '@src/lib/workspaces/scope'
import type { StatusPlacement, Destination } from '@src/lib/workspaces/status'
import {
  emptyStatus,
  pruneStatus,
  statusSchema,
  type StatusLayout,
} from '@src/lib/workspaces/status'
import { batch, computed, signal } from '@preact/signals-core'
import * as Schema from 'effect/Schema'
import isEqual from 'react-fast-compare'
import {
  area as presetArea,
  modeling,
  stackDesignFiles,
  withFiles,
} from '@src/lib/workspaces/presets'
import { LayoutType, type Layout as LegacyLayout } from '@src/lib/layout/types'
import type { WorkspaceFileRule } from '@src/lib/workspaces/matching'
import type { AreaContribution } from '@src/lib/workspaces/registry/contract'
import {
  revertSnapshot,
  type WorkspaceSnapshot as Snapshot,
  type HistoryStep,
} from '@src/lib/workspaces/history'

// A reserved placement has no mounted contribution or resource binding.
export const emptyId = 'workspace.empty'

// Preset defaults apply equally to restored, duplicated and newly opened Areas.
// Individual placements can override an Area's own settings.
export interface AreaPreset {
  config?: AreaConfig
  shortcuts?: readonly { id: string; label?: string }[]
  destination?: { id: string; label: string }
  preferBelow?: string
}

export interface Workspace {
  /** When supplied, the keys also define which contributions the picker offers. */
  areas?: Readonly<Record<string, AreaPreset>>
  projectCommands?: 'hidden'
  id: string
  /** The corresponding global destination for a scope-specific preset. */
  globalId?: string
  /** Scopes where this same layout can stay open as the Tab changes context. */
  scopes?: readonly WorkspaceScope[]
  label: string
  defaultScope: WorkspaceScope
  fileRules?: readonly (typeof WorkspaceFileRule.Type)[]
  layout: Layout
  statusBar?: StatusLayout
  defaultVersion: number
  /** A preset can adapt a saved arrangement from an older default version. */
  upgradeLayout?: (root: Layout, fromVersion: number) => Layout | undefined
}

const id = Schema.NonEmptyTrimmedString
const sizes = Schema.Array(
  Schema.Number.pipe(Schema.finite(), Schema.nonNegative())
)
const fraction = Schema.Number.pipe(Schema.between(0, 1))
const frame = Schema.Struct({
  x: fraction,
  y: fraction,
  width: fraction,
  height: fraction,
})
const area = Schema.Struct({
  kind: Schema.Literal('area'),
  id,
  areaId: id,
  scope: AreaScope,
})
const leaf = Schema.Struct({
  ...area.fields,
  collapsed: Schema.Boolean,
  /** Saved with the placement. The Area interprets its own settings. */
  config: Schema.optional(
    Schema.Record({
      key: Schema.String,
      value: Schema.Union(
        Schema.Boolean,
        Schema.String,
        Schema.Number.pipe(Schema.finite())
      ),
    })
  ),
})
export type LayoutLeaf = typeof leaf.Type
export type PendingPlacement = { kind: 'move' | 'add'; item: LayoutLeaf }
export type AreaConfig = LayoutLeaf['config']
/** Weights stay paired with every child, including collapsed Areas. */
export type Layout =
  | LayoutLeaf
  | {
      kind: 'split'
      id: string
      direction: 'horizontal' | 'vertical'
      sizes: readonly number[]
      children: readonly Layout[]
      /** Fractional bounds for interlocking Areas with no full-width or full-height cut. */
      frames?: readonly (typeof frame.Type)[]
    }
// A Split can contain another Split. Schema.suspend delays the reference to
// layoutSchema until the schema itself has been defined.
export const layoutSchema: Schema.Schema<Layout> = Schema.suspend(() =>
  Schema.Union(
    leaf,
    Schema.Struct({
      kind: Schema.Literal('split'),
      id,
      sizes,
      direction: Schema.Literal('horizontal', 'vertical'),
      children: Schema.Array(layoutSchema),
      frames: Schema.optional(Schema.Array(frame)),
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
// The saved version selects the shape to decode before migration. A Workspace's
// defaultVersion changes independently when its author revises the preset.
const workspaceDocument = Schema.Union(
  Schema.Struct({
    ...metadata,
    version: Schema.Literal(4),
    removedAreas: Schema.optional(Schema.Array(id)),
    // Older v4 layouts recorded removal only for Zookeeper.
    removedComposer: Schema.optional(Schema.Boolean),
    manualCollapses: Schema.optional(Schema.Array(id)),
    root: layoutSchema,
    statusBar: statusSchema,
  }),
  Schema.Struct({ ...metadata, version: Schema.Literal(1), root: v1Node }),
  Schema.Struct({
    ...metadata,
    version: Schema.Literal(2, 3),
    root: layoutSchema,
  })
)
const decodeDocument = Schema.decodeUnknownSync(workspaceDocument)

type Bindings = readonly Pick<AreaContribution, 'id' | 'scope'>[]
export function hasArea(item: LayoutLeaf, areas: Bindings) {
  return (
    item.areaId === emptyId ||
    areas.some((a) => a.id === item.areaId && a.scope === item.scope)
  )
}

function unavailable(layout: Layout, areas: Bindings) {
  return leaves(layout).filter((item) => !hasArea(item, areas))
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
  // New presets can wrap the entire former layout in a split with another Area.
  if (layout.id !== saved.id) {
    if (layout.kind !== 'split') return
    const index = layout.children.findIndex((child) => child.id === saved.id)
    if (index < 0) return
    const migrated = migrateV1(layout.children[index], saved, collapsed)
    if (!migrated) return
    const children = [...layout.children]
    children[index] = migrated
    return { ...layout, children }
  }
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
// Saved documents and live edits share these rules. For example, a list of
// numeric weights only makes sense if each child has exactly one weight.
export function validLayout(root: Layout): boolean {
  const ids = new Set<string>()
  function visit(node: Layout): boolean {
    if (ids.has(node.id)) return false
    ids.add(node.id)
    if (node.kind === 'area' && node.areaId === emptyId)
      return node.scope === 'global' && !node.collapsed
    if (node.kind === 'area') return true
    if (node.frames) {
      const frames = node.frames
      if (
        frames.length !== node.children.length ||
        frames.some(
          (a, i) =>
            !(
              a.x >= 0 &&
              a.y >= 0 &&
              a.width > 0 &&
              a.height > 0 &&
              a.x + a.width <= 1.000001 &&
              a.y + a.height <= 1.000001
            ) ||
            frames
              .slice(0, i)
              .some(
                (b) =>
                  a.x < b.x + b.width - 1e-6 &&
                  b.x < a.x + a.width - 1e-6 &&
                  a.y < b.y + b.height - 1e-6 &&
                  b.y < a.y + a.height - 1e-6
              )
        )
      )
        return false
    }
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
// Match only the original stock defaults. Resizing, replacing or
// collapsing a pane is a choice to keep the saved arrangement.
function previousPair(
  workspace: Workspace,
  version: number
): Layout | undefined {
  function split(sizes: number[], ...ids: string[]): Layout {
    return {
      kind: 'split',
      id: workspace.id,
      direction: 'horizontal',
      sizes,
      children: ids.map((id) => presetArea(id, 'global')),
    }
  }
  if (workspace.defaultVersion === 2 && version === 1) {
    if (workspace.id === 'manufacture')
      return split([60, 40], 'cad', 'manufacturing')
    // Classic Libraries restores Welcome beside the stock single-pane layout.
    if (workspace.id === 'home.library')
      return presetArea('home.libraries', 'global')
  }
  if (workspace.defaultVersion !== 3) return
  if (workspace.id === 'home') {
    if (version === 2) return split([26, 74], 'home.welcome', 'home.libraries')
    if (version === 3)
      return split([24, 52, 24], 'home.welcome', 'home.libraries', 'interface')
  }
  if (workspace.id === 'api' && version === 1)
    return split([45, 55], 'api.tokens', 'api.usage')
}

export function arrangementKey(workspace: Workspace, namespace?: string) {
  return namespace ? JSON.stringify([namespace, workspace.id]) : workspace.id
}

// Pre-Design tabs stored the editor by itself. Wrap that tree once so its
// placements, split weights and status links survive the new browser column.
function previousDesignLayout(workspace: Workspace): Layout | undefined {
  if (workspace.defaultVersion !== 2) return
  if (workspace.id === 'modeling') return modeling
  if (workspace.id === 'project') return withFiles(presetArea('ttc', 'project'))
}

// Upgrade the two old Interface presets. Custom layouts can still include
// Integrations. Preserve their order and the user's chosen placements.
function upgradeInterfaceLayout(root: Layout, preset: Layout): Layout {
  if (
    root.kind !== 'split' ||
    root.id !== 'api' ||
    root.direction !== 'horizontal' ||
    root.children.length !== 2 ||
    preset.kind !== 'split'
  )
    return root
  const [setup, activity] = root.children
  function stack(node: Layout, id: string, ids: string[]) {
    return (
      node.kind === 'split' &&
      node.id === id &&
      node.direction === 'vertical' &&
      node.children.length === ids.length &&
      node.children.every(
        (child, i) =>
          child.kind === 'area' &&
          child.id === ids[i] &&
          child.areaId === ids[i] &&
          child.collapsed ===
            (ids[i] === 'api.integrations' && ids.length === 3)
      )
    )
  }
  if (
    !stack(activity, 'api-activity', ['api.playground', 'api.usage']) ||
    !(
      stack(setup, 'api-setup', ['api.integrations', 'api.tokens']) ||
      stack(setup, 'api-setup', ['api.tokens', 'api.integrations']) ||
      stack(setup, 'api-setup', [
        'api.recipes',
        'api.tokens',
        'api.integrations',
      ])
    )
  )
    return root
  const [sidebar, main] = root.sizes
  return sidebar === 34 && main === 66
    ? preset
    : { ...preset, sizes: [main, sidebar] }
}

// Limit cleanup to built-ins removed from previously available layouts.
// Other unavailable Areas may belong to temporarily disabled extensions.
const retiredAreas = new Map<string, string | null>([
  ['api.recipes', 'api.playground'],
  ['zookeeper.projectDrawer', null],
])

// Preserve split weights and reuse a placement only if its replacement is absent.
function migrateAreas(root: Layout): Layout {
  const items = leaves(root)
  if (!items.some((item) => retiredAreas.has(item.areaId))) return root
  const ids = new Set(items.map((item) => item.areaId))
  function visit(node: Layout): Layout | undefined {
    if (node.kind === 'area') {
      const areaId = retiredAreas.get(node.areaId)
      if (areaId === undefined) return node
      if (areaId === null || ids.has(areaId)) return
      ids.add(areaId)
      return { ...node, areaId, scope: 'global' }
    }
    const children: Layout[] = []
    const sizes: number[] = []
    node.children.forEach((child, i) => {
      const next = visit(child)
      if (next) {
        children.push(next)
        sizes.push(node.sizes[i])
      }
    })
    if (!children.length) return
    if (children.length === 1 && node.children.length > 1) return children[0]
    return {
      ...node,
      children,
      sizes: sizes.some(Boolean) ? sizes : sizes.map(() => 1),
    }
  }
  // A workspace containing only Project Drawer now opens Projects.
  return visit(root) ?? presetArea(items[0].id, 'global', 'cad')
}

export type Arrangement = ReturnType<typeof createArrangement>
export function createArrangement(
  workspace: Workspace,
  legacy?: LegacyLayout,
  storage?: Pick<Storage, 'getItem' | 'setItem'>,
  areas?: Bindings | (() => Bindings),
  namespace?: string
) {
  const key = 'zds.workspace.' + arrangementKey(workspace, namespace)
  const fileLocks = createFileLocks()
  const removedAreas = new Set<string>()
  const manualCollapses = new Set<string>()
  let layout = structuredClone(workspace.layout)
  let statusBar = workspace.statusBar ?? emptyStatus
  const bindings = () => (typeof areas === 'function' ? areas() : areas)
  let writable = true
  let addDesignBrowser = false
  try {
    // Personal defaults live in Settings. A Tab's unsaved edits must not
    // become the starting layout for another Tab.
    if (!workspace.id.startsWith('user.')) storage ??= window.localStorage
    const raw = storage?.getItem(key) ?? null
    if (raw !== null) {
      const parsed = decodeDocument(JSON.parse(raw))
      const pair = previousPair(workspace, parsed.defaultVersion)
      const previous =
        parsed.defaultVersion === 1
          ? previousDesignLayout(workspace)
          : undefined
      const upgradeInterface =
        ['api', 'interface-project'].includes(workspace.id) &&
        workspace.defaultVersion === 3 &&
        [1, 2].includes(parsed.defaultVersion)
      // Home used version 1 both before and after Recent Chats was added.
      // Only the original single Area needs the new split.
      const previousHome =
        workspace.id === 'home.composer' &&
        workspace.defaultVersion === 2 &&
        parsed.defaultVersion === 1
      const restored =
        parsed.version === 1
          ? migrateV1(previous ?? pair ?? layout, parsed.root)
          : parsed.root
      const upgrade =
        parsed.workspace === workspace.id &&
        parsed.defaultVersion < workspace.defaultVersion &&
        workspace.upgradeLayout &&
        restored &&
        validLayout(restored)
          ? workspace.upgradeLayout(restored, parsed.defaultVersion)
          : undefined
      if (
        parsed.workspace === workspace.id &&
        (pair ||
          previousHome ||
          previous ||
          upgradeInterface ||
          (upgrade && validLayout(upgrade)) ||
          parsed.defaultVersion === workspace.defaultVersion) &&
        restored &&
        validLayout(restored)
      ) {
        let updated = upgrade ?? restored
        if (
          previousHome &&
          restored.kind === 'area' &&
          restored.id === 'home.composer' &&
          restored.areaId === 'home.composer'
        )
          updated = updateLayout(layout, restored.id, () => restored)
        const removedViewer =
          workspace.id === 'manufacture' &&
          parsed.version === 4 &&
          parsed.removedAreas?.includes('viewer')
        if (pair && !removedViewer && isEqual(restored, pair)) updated = layout
        else if (upgradeInterface)
          updated = upgradeInterfaceLayout(updated, workspace.layout)
        else if (previous) addDesignBrowser = true
        layout = validLayout(updated) ? updated : restored
        if (parsed.version === 4) {
          statusBar = parsed.statusBar
          for (const areaId of parsed.removedAreas ?? [])
            if (!retiredAreas.has(areaId)) removedAreas.add(areaId)
          if (parsed.removedComposer) removedAreas.add('ttc')
          for (const id of parsed.manualCollapses ?? []) manualCollapses.add(id)
        }
      } else writable = false
    } else if (legacy) {
      const previous = previousDesignLayout(workspace)
      const migrated = migrateV1(previous ?? layout, migrateV6(legacy))
      if (migrated) {
        layout = migrated
        addDesignBrowser = !!previous
      }
    }
  } catch {
    writable = false
  }
  // A saved arrangement may predate settings added to a default placement.
  // Keep the user's layout and any explicit override on the same Area type.
  if (layout !== workspace.layout) {
    for (const preset of leaves(workspace.layout)) {
      if (!preset.config) continue
      layout = updateLayout(layout, preset.id, (node) =>
        node.kind === 'area' &&
        node.areaId === preset.areaId &&
        node.scope === preset.scope &&
        !node.config
          ? { ...node, config: preset.config }
          : node
      )
    }
  }
  layout = migrateAreas(layout)
  if (
    addDesignBrowser &&
    !leaves(layout).some((item) => item.areaId === 'home.libraries')
  ) {
    const updated = stackDesignFiles(layout)
    if (validLayout(updated)) layout = updated
  }
  layout = compactEmpty(layout)
  let saved = layout

  const current = signal<Snapshot>({
    root: layout,
    statusBar: pruneStatus(statusBar, layout),
  })
  // A fold inherited from another preset belongs only to the presentation.
  // Keep snapshots and the undo stack independent of these temporary folds.
  const carried = signal<ReadonlySet<string>>(new Set())
  const presented = computed(() => {
    const root = current.value.root
    const ids = carried.value
    if (!ids.size) return root
    return collapsePeers(root, (item) => !ids.has(item.id)) ?? root
  })
  const reveal = signal<{ placementId: string } | undefined>()
  // A pending placement only applies to the snapshot where it started.
  const pendingPlacement = signal<PendingPlacement>()
  const dropPreview = signal<
    { placement: StatusPlacement; to: Destination } | undefined
  >()
  const history = () => ({
    undo: [] as HistoryStep[],
    redo: [] as HistoryStep[],
  })
  const navigationRevision = signal(0)
  const navigating = signal(false)
  const committed = history()
  // A draft belongs to this Tab. Other Tabs only inherit the last submitted layout.
  const draft = signal<
    ReturnType<typeof history> & { initial: Snapshot; restoreLocks: () => void }
  >()
  const arranging = computed(() => !!draft.value)
  function begin() {
    pendingPlacement.value = undefined
    if (!draft.peek())
      draft.value = {
        ...history(),
        initial: current.peek(),
        restoreLocks: fileLocks.checkpoint(),
      }
  }
  function finish(submit: boolean) {
    const session = draft.peek()
    if (!session) return
    const next = current.peek()
    batch(() => {
      pendingPlacement.value = undefined
      current.value = session.initial
      draft.value = undefined
      if (submit && next !== session.initial) record(next)
      else if (!submit) session.restoreLocks()
      else fileLocks.retain(leaves(session.initial.root))
    })
  }
  const submit = () => finish(true)
  const cancel = () => finish(false)
  const problem = signal(
    writable
      ? undefined
      : 'This saved layout could not be read. Edits will stay in this Tab.'
  )
  function apply(next: Snapshot) {
    pendingPlacement.value = undefined
    if (!draft.peek()) {
      fileLocks.retain(leaves(next.root))
      const remaining = new Set(leaves(next.root).map((item) => item.areaId))
      for (const { areaId } of leaves(current.peek().root)) {
        if (areaId !== emptyId && !remaining.has(areaId))
          removedAreas.add(areaId)
      }
      for (const areaId of remaining) removedAreas.delete(areaId)
    }
    current.value = next
    if (draft.peek() || !writable || !storage) return
    const installed = bindings()
    if (
      installed &&
      !isEqual(unavailable(next.root, installed), unavailable(saved, installed))
    ) {
      problem.value =
        'An Area is unavailable. The saved arrangement has been preserved.'
      return
    }
    try {
      const collapsed = leaves(next.root)
        .filter((item) => item.collapsed && manualCollapses.has(item.id))
        .map((item) => item.id)
      storage.setItem(
        key,
        JSON.stringify({
          version: 4,
          removedAreas: removedAreas.size ? [...removedAreas] : undefined,
          manualCollapses: collapsed.length ? collapsed : undefined,
          workspace: workspace.id,
          defaultVersion: workspace.defaultVersion,
          ...next,
        })
      )
      saved = next.root
      problem.value = undefined
    } catch {
      problem.value = 'Could not save the layout. Edits will stay in this Tab.'
    }
  }
  function record(next: Snapshot, changed?: HistoryStep['changed']) {
    const previous = current.peek()
    if (next.root !== previous.root && carried.peek().size) {
      // Layout controls edit the presented tree. Strip inherited folds before
      // recording edits and release any placements explicitly expanded.
      const remaining = new Set<string>()
      for (const item of leaves(next.root)) {
        if (!item.collapsed || !carried.peek().has(item.id)) continue
        remaining.add(item.id)
        next = {
          ...next,
          root: updateLayout(next.root, item.id, () => ({
            ...item,
            collapsed: false,
          })),
        }
      }
      carried.value = remaining
    }
    if (!validLayout(next.root)) return
    const compact = compactEmpty(next.root)
    if (compact !== next.root) next = { ...next, root: compact }
    if (next === previous) {
      apply(next)
      return
    }
    const { undo, redo } = draft.peek() ?? committed
    const step = { snapshot: previous, changed }
    undo.push(step)
    if (undo.length > 50) undo.shift()
    redo.length = 0
    if (!changed && !draft.peek()) {
      const old = leaves(previous.root)
      for (const item of leaves(next.root)) {
        if (item.collapsed && old.some((a) => a.id === item.id && !a.collapsed))
          manualCollapses.add(item.id)
      }
    }
    apply(next)
    return step
  }
  function available(direction: 'undo' | 'redo') {
    void navigationRevision.value
    void current.value
    const step = (draft.value ?? committed)[direction].at(-1)
    return (
      !!step &&
      !navigating.value &&
      (!step.navigate || step.navigate.available())
    )
  }
  function follow(step: HistoryStep, direction: 'undo' | 'redo') {
    const stack = committed[direction]
    if (!step.navigate || stack.at(-1) !== step || !available(direction))
      return false
    const finish = (switched: boolean) => {
      if (!switched) return false
      const index = stack.indexOf(step)
      if (index >= 0) stack.splice(index, 1)
      navigationRevision.value++
      step.changed?.(direction === 'redo')
      return true
    }
    pendingPlacement.value = undefined
    const result = step.navigate.run()
    if (typeof result === 'boolean') return finish(result)
    navigating.value = true
    return result.then(finish).finally(() => {
      navigating.value = false
    })
  }
  function undoStep(step: HistoryStep) {
    const { undo, redo } = draft.peek() ?? committed
    const index = undo.indexOf(step)
    if (index < 0 || navigating.peek()) return false
    if (step.navigate) return follow(step, 'undo')
    const latest = current.peek()
    const later = undo.slice(index + 1)
    const after = later[0]?.snapshot ?? latest
    // Rebase the remaining history as well as the live layout, so Undo of
    // a later manual edit cannot resurrect an earlier Zookeeper change.
    const rebased: Snapshot[] = []
    for (const snapshot of [...later.map((item) => item.snapshot), latest]) {
      const next = revertSnapshot(step.snapshot, after, snapshot)
      if (!next || !validLayout(next.root)) return false
      rebased.push(next)
    }
    later.forEach((item, i) => {
      item.snapshot = rebased[i]
    })
    undo.splice(index, 1)
    step.snapshot = latest
    redo.push(step)
    step.changed?.(false)
    apply(rebased[rebased.length - 1])
    return true
  }
  function handle(step: HistoryStep) {
    return {
      canUndo: () => {
        void navigationRevision.value
        return (
          !arranging.value &&
          current.value !== undefined &&
          !navigating.value &&
          (step.navigate
            ? committed.undo.at(-1) === step && step.navigate.available()
            : committed.undo.includes(step))
        )
      },
      undo: () => !draft.peek() && undoStep(step),
    }
  }
  function set(root: Layout) {
    const previous = current.peek()
    record(
      root === previous.root
        ? previous
        : { root, statusBar: pruneStatus(previous.statusBar, root) }
    )
  }
  return {
    definition: workspace,
    fileLocks,
    manuallyCollapsed: (id: string) => manualCollapses.has(id),
    // A file change can select another preset in the same Tab. Carry the fold
    // without saving a new default or recording a layout edit.
    keepCollapsed(areaId: string, source: Layout) {
      if (draft.peek()) return
      const placements = leaves(source).filter((item) => item.areaId === areaId)
      if (!placements.length || placements.some((item) => !item.collapsed))
        return
      const root = presented.peek()
      const folded = collapsePeers(root, (item) => item.areaId !== areaId)
      if (!folded || folded === root) return
      const ids = new Set(carried.peek())
      for (const item of leaves(root)) {
        if (item.areaId === areaId && !item.collapsed) ids.add(item.id)
      }
      carried.value = ids
    },
    automate(
      root: Layout,
      statusBar: StatusLayout,
      changed: NonNullable<HistoryStep['changed']>
    ) {
      if (draft.peek()) return
      const step = record(
        { root, statusBar: pruneStatus(statusBar, root) },
        changed
      )
      if (step) return handle(step)
    },
    navigationStep(
      direction: 'new' | 'undo' | 'redo',
      navigate: NonNullable<HistoryStep['navigate']>,
      changed?: HistoryStep['changed']
    ) {
      const entry = { snapshot: current.peek(), changed, navigate }
      const stack = direction === 'redo' ? committed.redo : committed.undo
      stack.push(entry)
      if (stack.length > 50) stack.shift()
      if (direction === 'new') committed.redo.length = 0
      navigationRevision.value++
      return handle(entry)
    },
    wasRemoved: (areaId: string) => removedAreas.has(areaId),
    get: () => presented.value,
    statusBar: computed(() => current.value.statusBar),
    setStatus(statusBar: StatusLayout) {
      record({
        ...current.peek(),
        statusBar: pruneStatus(statusBar, current.peek().root),
      })
    },
    statusChoices: signal<
      readonly { placement: StatusPlacement; label: string }[]
    >([]),
    statusTarget: signal<{ element: HTMLElement; layout: StatusLayout }>(),
    dropPreview,
    pendingPlacement,
    reveal,
    revealPlacement(placementId: string) {
      const root = current.peek().root
      if (carried.peek().has(placementId)) {
        const ids = new Set(carried.peek())
        ids.delete(placementId)
        carried.value = ids
      }
      const item = leaves(root).find((a) => a.id === placementId)
      if (!item || item.areaId === emptyId) return
      if (item.collapsed)
        set(
          updateLayout(root, item.id, () => ({
            ...item,
            collapsed: false,
          }))
        )
      reveal.value = { placementId }
    },
    set,
    arranging,
    begin,
    submit,
    cancel,
    problem,
    canUndo: () => available('undo'),
    canRedo: () => available('redo'),
    undo() {
      const step = (draft.peek() ?? committed).undo.at(-1)
      if (step) void undoStep(step)
    },
    redo() {
      const { undo, redo } = draft.peek() ?? committed
      const next = redo.at(-1)
      if (!next || navigating.peek()) return
      if (next.navigate) {
        void follow(next, 'redo')
        return
      }
      redo.pop()
      const snapshot = next.snapshot
      next.snapshot = current.peek()
      undo.push(next)
      next.changed?.(true)
      apply(snapshot)
    },
    canReset: (definition: Workspace) =>
      !isEqual(
        current.value.root,
        compactEmpty(migrateAreas(definition.layout))
      ) ||
      !isEqual(current.value.statusBar, definition.statusBar ?? emptyStatus),
    reset: (definition: Workspace) =>
      record({
        root: migrateAreas(structuredClone(definition.layout)),
        statusBar: definition.statusBar ?? emptyStatus,
      }),
  }
}

// Only combine gaps whose union is still one rectangle.
function joinFrames(a: typeof frame.Type, b: typeof frame.Type) {
  const close = (x: number, y: number) => Math.abs(x - y) < 1e-8
  if (
    close(a.y, b.y) &&
    close(a.height, b.height) &&
    (close(a.x + a.width, b.x) || close(b.x + b.width, a.x))
  ) {
    return {
      ...a,
      x: Math.min(a.x, b.x),
      width: Math.min(1, a.width + b.width),
    }
  }
  if (
    close(a.x, b.x) &&
    close(a.width, b.width) &&
    (close(a.y + a.height, b.y) || close(b.y + b.height, a.y))
  ) {
    return {
      ...a,
      y: Math.min(a.y, b.y),
      height: Math.min(1, a.height + b.height),
    }
  }
}

// A completely empty branch has no placements to protect or dividers to keep.
export function compactEmpty(
  root: Layout,
  gutterWeights?: ReadonlyMap<string, number>
): Layout {
  if (root.kind === 'area') return root
  const children = root.children.map((child) =>
    compactEmpty(child, gutterWeights)
  )
  const isEmpty = (node: Layout) =>
    node.kind === 'area' && node.areaId === emptyId
  if (children.every(isEmpty)) return children[0]
  if (root.frames) {
    const frames = [...root.frames]
    const sizes = [...root.sizes]
    for (let i = 0; i < children.length; i++) {
      if (!isEmpty(children[i])) continue
      for (let j = i + 1; j < children.length; j++) {
        if (!isEmpty(children[j])) continue
        const union = joinFrames(frames[i], frames[j])
        if (!union) continue
        frames[i] = union
        frames.splice(j, 1)
        children.splice(j, 1)
        sizes[i] += sizes[j]
        sizes.splice(j, 1)
        j = i
      }
    }
    return children.length === root.children.length &&
      children.every((child, i) => child === root.children[i])
      ? root
      : { ...root, frames, sizes, children }
  }
  const kept: Layout[] = []
  const weights: number[] = []
  for (const [i, child] of children.entries()) {
    if (kept.length && isEmpty(child) && isEmpty(kept[kept.length - 1])) {
      // The merged gap also occupies the divider that separated the two gaps.
      weights[weights.length - 1] +=
        root.sizes[i] + (gutterWeights?.get(root.id) ?? 0)
    } else {
      kept.push(child)
      weights.push(root.sizes[i])
    }
  }
  return kept.length === children.length &&
    children.every((child, i) => child === root.children[i])
    ? root
    : { ...root, children: kept, sizes: weights }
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

// Other Areas may have folded on the first Home prompt without changing the layout.
function withoutCollapses(node: Layout): Layout {
  return node.kind === 'area'
    ? { ...node, collapsed: false }
    : { ...node, children: node.children.map(withoutCollapses) }
}

/** Carry a visible Area across a preset change without overriding user edits. */
export function revealDefaultArea(arrangement: Arrangement, areaId: string) {
  const root = arrangement.get()
  const target = leaves(root).find((item) => item.areaId === areaId)
  if (
    !target?.collapsed ||
    arrangement.arranging.peek() ||
    arrangement.manuallyCollapsed(target.id) ||
    !isEqual(
      withoutCollapses(root),
      withoutCollapses(arrangement.definition.layout)
    )
  )
    return root
  return revealArea(root, areaId)
}

/** Collapse peers in a single undoable edit. Never leave the workspace blank. */
export function collapseOthers(
  arrangement: Arrangement,
  keep: (item: LayoutLeaf) => boolean,
  reveal?: string
) {
  if (arrangement.arranging.peek()) return
  const root = arrangement.get()
  const next = collapsePeers(
    reveal ? revealDefaultArea(arrangement, reveal) : root,
    keep
  )
  if (next && next !== root) arrangement.set(next)
}

function collapsePeers(root: Layout, keep: (item: LayoutLeaf) => boolean) {
  const open = leaves(root).filter((item) => !item.collapsed)
  const others = open.filter((item) => !keep(item))
  if (others.length === open.length) return
  let next = root
  for (const item of others)
    next = updateLayout(next, item.id, () => ({ ...item, collapsed: true }))
  return next
}
