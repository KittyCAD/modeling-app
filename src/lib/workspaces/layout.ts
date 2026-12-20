import type { Scope } from '@src/lib/workspaces/scope'
import type { HeadlessSource } from '@src/lib/workspaces/pinProject'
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
  designToolbar,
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

export interface Workspace {
  id: string
  /** Global preset this Workspace replaces in the picker while a project is open. */
  globalId?: string
  projectWorkspaceId?: string
  label: string
  defaultScope: Scope
  fileRules?: readonly (typeof WorkspaceFileRule.Type)[]
  layout: Layout
  optionalAreas?: readonly Pick<LayoutLeaf, 'areaId' | 'scope'>[]
  statusBar?: StatusLayout
  defaultVersion: number
}

const id = Schema.NonEmptyTrimmedString
const sizes = Schema.Array(
  Schema.Number.pipe(Schema.finite(), Schema.nonNegative())
)
const area = Schema.Struct({
  kind: Schema.Literal('area'),
  id,
  areaId: Schema.transform(id, id, {
    decode: (value) =>
      value === 'composer' || value === 'home.ttc'
        ? 'home.composer'
        : value === 'recent-chats'
          ? 'zookeeper.recent'
          : value,
    encode: (value) => value,
  }),
  scope: Schema.Literal('global', 'project', 'file'),
})
const leaf = Schema.Struct({
  ...area.fields,
  /** Only the source preference persists. A live tab or project belongs to the arrangement. */
  binding: Schema.optional(Schema.Literal('workspace', 'selection', 'tab')),
  collapsed: Schema.Boolean,
  autoCollapse: Schema.optional(Schema.Boolean),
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
    if (
      node.kind === 'area' &&
      node.scope === 'global' &&
      node.binding &&
      node.binding !== 'workspace'
    )
      return false
    if (node.kind === 'area' && node.areaId === emptyId)
      return node.scope === 'global' && !node.collapsed
    // Area scope describes its input. The placement can use a pinned tab
    // or the contribution's empty view when the parent lacks that input.
    if (node.kind === 'area') return true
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
// Match only the original two-pane defaults. Resizing, replacing or
// collapsing a pane is a choice to keep the saved arrangement.
function previousPair(
  workspace: Workspace,
  version: number
): Layout | undefined {
  if (workspace.defaultVersion !== 3) return
  const home = workspace.id === 'home' && version === 2
  if (!home && !(workspace.id === 'api' && version === 1)) return
  return {
    kind: 'split',
    id: workspace.id,
    direction: 'horizontal',
    sizes: home ? [26, 74] : [45, 55],
    children: (home
      ? ['home.welcome', 'home.libraries']
      : ['api.tokens', 'api.usage']
    ).map((id) => ({
      kind: 'area',
      id,
      areaId: id,
      scope: 'global',
      collapsed: false,
    })),
  }
}

export function arrangementKey(workspace: Workspace, namespace?: string) {
  return namespace ? JSON.stringify([namespace, workspace.id]) : workspace.id
}

// Pre-Design tabs stored the editor by itself. Wrap that tree once so its
// placements, split weights and status links survive the new browser column.
function previousDesignLayout(workspace: Workspace): Layout | undefined {
  if (workspace.id === 'modeling' && workspace.defaultVersion === 9)
    return modeling
  if (workspace.id === 'project' && workspace.defaultVersion === 7)
    return withFiles(presetArea('ttc', 'project'))
}

function addLibraries(root: Layout): Layout {
  if (leaves(root).some((item) => item.areaId === 'home.libraries')) return root
  return {
    kind: 'split',
    id: 'design',
    direction: 'horizontal',
    sizes: [21, 79],
    children: [presetArea('home.libraries', 'global'), root],
  }
}

// Stack Libraries and Files in the original four-column Manufacture layout.
function upgradeManufacture(root: Layout): Layout {
  if (
    root.kind !== 'split' ||
    root.id !== 'manufacture' ||
    root.direction !== 'horizontal' ||
    root.children.length !== 4
  )
    return root
  const [libraries, files, viewer, factory] = root.children
  if (
    libraries.kind !== 'area' ||
    libraries.areaId !== 'home.libraries' ||
    files.kind !== 'area' ||
    files.id !== 'files' ||
    files.areaId !== 'files' ||
    viewer.id !== 'viewer' ||
    factory.id !== 'factory'
  )
    return root
  return {
    ...root,
    sizes: [20, 32, 25],
    children: [
      {
        kind: 'split',
        id: 'manufacture-browser',
        direction: 'vertical',
        sizes: [50, 50],
        children: [libraries, files],
      },
      viewer,
      factory,
    ],
  }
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

// Retire only these built-in types. Other missing plugins can come back.
const retiredManufacture = ['factory.make', 'home.manufacture']
const retiredAreas = new Map<string, string | null>([
  ['analysis', null],
  ['home.analysis', null],
  ['assembly-guide', null],
  ['assembly-guide.start', null],
  ['assembly-instructions', null],
  ['assembly-instructions.guide', null],
  ['api.recipes', 'api.playground'],
  ['factory.history', 'manufacturing'],
  ...retiredManufacture.map((id) => [id, null] as const),
  ['home.widgets', null],
  ['home.chat', 'home.composer'],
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
      if (node.areaId === 'home.chat' && ids.has('ttc')) return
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
  const remaining = visit(root)
  if (remaining) return remaining
  // A custom workspace can consist entirely of retired shortcuts.
  const first = items[0]
  if (first.areaId === 'zookeeper.projectDrawer')
    return presetArea(first.id, 'global', 'cad')
  if (first.areaId === 'home.widgets')
    return presetArea(first.id, 'global', 'home.welcome')
  const shortcut = items.find((item) =>
    retiredManufacture.includes(item.areaId)
  )
  return shortcut
    ? presetArea(shortcut.id, 'global', 'manufacturing')
    : presetArea(root.id, 'global', emptyId)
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
  const removedAreas = new Set<string>()
  const manualCollapses = new Set<string>()
  let layout = structuredClone(workspace.layout)
  let statusBar = workspace.statusBar ?? emptyStatus
  const optional =
    workspace.optionalAreas?.map(({ areaId, scope }) => ({
      id: areaId,
      scope,
    })) ?? []
  const bindings = () => (typeof areas === 'function' ? areas() : areas)
  let writable = true
  try {
    // Personal defaults live in Settings. A Tab's unsaved edits must not
    // become the starting layout for another Tab.
    if (!workspace.id.startsWith('user.')) storage ??= window.localStorage
    const raw = storage?.getItem(key) ?? null
    if (raw !== null) {
      const parsed = decodeDocument(JSON.parse(raw))
      const pair = previousPair(workspace, parsed.defaultVersion)
      const previous = previousDesignLayout(workspace)
      const beforeLibraries = previous && parsed.defaultVersion === 1
      const upgradeDesign =
        previous &&
        parsed.defaultVersion >= 1 &&
        parsed.defaultVersion < workspace.defaultVersion
      const upgradeFactory =
        workspace.layout.id === 'manufacture' &&
        workspace.defaultVersion === 7 &&
        [4, 5, 6].includes(parsed.defaultVersion)
      const upgradeInterface =
        ['api', 'interface-project', 'interface-file'].includes(workspace.id) &&
        workspace.defaultVersion === 3 &&
        [1, 2].includes(parsed.defaultVersion)
      const upgradeBrowser =
        upgradeDesign ||
        (workspace.id === 'design' &&
          workspace.defaultVersion === 2 &&
          parsed.defaultVersion === 1)
      // Home used version 1 both before and after Recent Chats was added.
      // Only the original single Area needs the new split.
      const previousHome =
        workspace.id === 'home.composer' &&
        workspace.defaultVersion === 2 &&
        parsed.defaultVersion === 1
      const priorLayout = beforeLibraries ? previous : (pair ?? layout)
      const candidate =
        parsed.version === 1 ? migrateV1(priorLayout, parsed.root) : parsed.root
      const restored =
        beforeLibraries && candidate ? addLibraries(candidate) : candidate
      if (
        parsed.workspace === workspace.id &&
        (pair ||
          previousHome ||
          upgradeBrowser ||
          upgradeInterface ||
          upgradeFactory ||
          parsed.defaultVersion === workspace.defaultVersion) &&
        restored &&
        validLayout(restored)
      ) {
        let updated = restored
        if (upgradeFactory) {
          updated =
            parsed.defaultVersion === 4
              ? upgradeManufacture(restored)
              : restored
          if (updated.kind === 'split' && updated.id === 'manufacture') {
            updated = updateLayout(updated, 'viewer', (node) =>
              node.kind === 'area' && node.areaId === 'kcl.modeling'
                ? { ...node, areaId: 'viewer' }
                : node
            )
          }
          // Adopt the new source only for unchanged preset placements.
          for (const preset of leaves(workspace.layout)) {
            if (!preset.binding) continue
            updated = updateLayout(updated, preset.id, (node) =>
              node.kind === 'area' &&
              node.areaId === preset.areaId &&
              !node.binding
                ? { ...node, binding: preset.binding }
                : node
            )
          }
        } else if (
          previousHome &&
          restored.kind === 'area' &&
          restored.id === 'home.composer' &&
          restored.areaId === 'home.composer'
        )
          updated = updateLayout(layout, restored.id, () => restored)
        if (pair && isEqual(restored, pair)) updated = layout
        else if (upgradeInterface)
          updated = upgradeInterfaceLayout(updated, workspace.layout)
        if (upgradeBrowser && parsed.defaultVersion < 6)
          updated = stackDesignFiles(updated)
        if (
          upgradeDesign &&
          workspace.id === 'modeling' &&
          [6, 7].includes(parsed.defaultVersion)
        )
          updated = updateLayout(updated, 'left-toolbar', (node) =>
            designToolbar(node, parsed.defaultVersion)
          )
        layout = validLayout(updated) ? updated : restored
        if (parsed.version === 4) {
          // Upgrade only the previous default. Keep customized bars intact.
          const saved = parsed.statusBar
          const [launcher] = saved.end
          const previousDefault =
            !saved.start.length &&
            !saved.hidden.length &&
            saved.end.length === 1 &&
            launcher.kind === 'launcher' &&
            launcher.companionId === 'activity.unread' &&
            workspace.statusBar?.start.some(
              (p) =>
                p.kind === 'launcher' && p.companionId === launcher.companionId
            )
          if (!previousDefault) statusBar = saved
          for (const areaId of parsed.removedAreas ?? [])
            if (!retiredAreas.has(areaId)) removedAreas.add(areaId)
          if (parsed.removedComposer) removedAreas.add('ttc')
          for (const id of parsed.manualCollapses ?? []) manualCollapses.add(id)
        }
      } else writable = false
    } else if (legacy) {
      const previous = previousDesignLayout(workspace)
      const migrated = migrateV1(previous ?? layout, migrateV6(legacy))
      if (migrated)
        layout = previous ? stackDesignFiles(addLibraries(migrated)) : migrated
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
  let saved = layout

  const current = signal<Snapshot>({
    root: layout,
    statusBar: pruneStatus(statusBar, layout),
  })
  // Layout edits preserve untouched leaf references. Restore just those leaves
  // before saving so an explicit expansion wins and unrelated edits stay clean.
  const temporary = signal<{
    select: (root: Layout) => LayoutLeaf[]
    folded: Map<LayoutLeaf, LayoutLeaf>
    originals: Map<LayoutLeaf, LayoutLeaf>
  }>()
  const visible = computed(() =>
    replaceLeaves(current.value.root, temporary.value?.folded)
  )
  const reveal = signal<{ placementId: string } | undefined>()
  const dropPreview = signal<
    { placement: StatusPlacement; to: Destination } | undefined
  >()
  const history = () => ({
    undo: [] as HistoryStep[],
    redo: [] as HistoryStep[],
  })
  const navigationRevision = signal(0)
  const committed = history()
  // A draft belongs to this Tab. Other Tabs only inherit the last submitted layout.
  const draft = signal<ReturnType<typeof history> & { initial: Snapshot }>()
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
      if (submit && next !== session.initial) record(next)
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
    if (!draft.peek()) {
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
    const known = installed && [...installed, ...optional]
    if (!knownAreas(next.root, known) || !knownAreas(saved, known)) {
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
    const root = replaceLeaves(next.root, temporary.peek()?.originals)
    if (root !== next.root) next = { ...next, root }
    if (!validLayout(next.root)) return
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
        if (
          item.collapsed &&
          old.some(
            (a) =>
              a.id === item.id &&
              (!a.collapsed || (a.autoCollapse && !item.autoCollapse))
          )
        )
          manualCollapses.add(item.id)
      }
    }
    apply(next)
    return step
  }
  function undoStep(step: HistoryStep) {
    const { undo, redo } = draft.peek() ?? committed
    const index = undo.indexOf(step)
    if (index < 0) return false
    if (step.navigate) {
      if (index !== undo.length - 1 || !step.navigate('undo')) return false
      undo.pop()
      navigationRevision.value++
      step.changed?.(false)
      return true
    }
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
          committed.undo.includes(step)
        )
      },
      undo: () => !draft.peek() && undoStep(step),
    }
  }
  function set(root: Layout) {
    const previous = current.peek()
    record(
      root === previous.root || root === visible.peek()
        ? previous
        : { root, statusBar: pruneStatus(previous.statusBar, root) }
    )
  }
  return {
    pins: signal(new Map<string, { areaId: string; source: symbol }>()),
    projectSelection: signal<HeadlessSource>(),
    followsSelection: computed(() =>
      leaves(current.value.root).some((item) => item.binding === 'selection')
    ),
    definition: workspace,
    manuallyCollapsed: (id: string) => manualCollapses.has(id),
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
      changed: NonNullable<HistoryStep['changed']>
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
    get: () => visible.value,
    savedLayout: () => current.value.root,
    collapseTemporarily(select: ((root: Layout) => LayoutLeaf[]) | undefined) {
      if (temporary.peek()?.select === select) return
      if (!select) {
        temporary.value = undefined
        return
      }
      const folded = new Map<LayoutLeaf, LayoutLeaf>()
      const originals = new Map<LayoutLeaf, LayoutLeaf>()
      for (const item of select(current.peek().root)) {
        if (item.collapsed) continue
        const tab = { ...item, collapsed: true }
        folded.set(item, tab)
        originals.set(tab, item)
      }
      temporary.value = { select, folded, originals }
    },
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
    reveal,
    revealPlacement(placementId: string) {
      const root = visible.peek()
      const item = leaves(root).find((a) => a.id === placementId)
      if (!item || item.areaId === emptyId) return
      if (item.collapsed || item.autoCollapse)
        set(
          updateLayout(root, item.id, () => ({
            ...item,
            autoCollapse: undefined,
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
    canUndo: () => {
      void navigationRevision.value
      return (
        current.value !== undefined && !!(draft.value ?? committed).undo.length
      )
    },
    canRedo: () => {
      void navigationRevision.value
      return (
        current.value !== undefined && !!(draft.value ?? committed).redo.length
      )
    },
    undo() {
      const step = (draft.peek() ?? committed).undo.at(-1)
      if (step) undoStep(step)
    },
    redo() {
      const { undo, redo } = draft.peek() ?? committed
      const next = redo.at(-1)
      if (!next) return
      if (next.navigate) {
        if (!next.navigate('redo')) return
        redo.pop()
        navigationRevision.value++
        next.changed?.(true)
        return
      }
      redo.pop()
      const snapshot = next.snapshot
      next.snapshot = current.peek()
      undo.push(next)
      next.changed?.(true)
      apply(snapshot)
    },
    reset: (definition: Workspace) =>
      record({
        root: migrateAreas(structuredClone(definition.layout)),
        statusBar: definition.statusBar ?? emptyStatus,
      }),
  }
}

function replaceLeaves(
  root: Layout,
  replacements?: Map<LayoutLeaf, LayoutLeaf>
): Layout {
  if (!replacements?.size) return root
  if (root.kind === 'area') return replacements.get(root) ?? root
  const children = root.children.map((child) =>
    replaceLeaves(child, replacements)
  )
  return children.some((child, index) => child !== root.children[index])
    ? { ...root, children }
    : root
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

// Resolve automatic visibility without writing history or overriding a user's toggle.
export function areaVisibility(
  root: Layout,
  areas: readonly AreaContribution[]
) {
  let layout = root
  for (const item of leaves(root)) {
    if (!item.autoCollapse) continue
    const area = areas.find((a) => a.id === item.areaId)
    if (area?.scope !== 'global' || !area.empty) continue
    const collapsed = area.empty.value
    if (collapsed !== item.collapsed)
      layout = updateLayout(layout, item.id, () => ({ ...item, collapsed }))
  }
  return layout
}
