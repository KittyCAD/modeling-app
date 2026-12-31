import type { EntityReference } from '@kittycad/lib'
import { artifactToEntityRef } from '@src/lang/queryAst'
import { getBodiesFromArtifactGraph } from '@src/lang/std/artifactGraph'
import type { ArtifactGraph, VariableMap } from '@src/lang/wasm'
import type { KclValueView } from '@rust/kcl-lib/bindings/KclValueView'
import type {
  BillOfMaterials,
  SourceReport,
  BomPart,
} from '@src/lib/billOfMaterials/billOfMaterials'
import type { ModelingViewContext } from '@src/lib/kcl/registry/contract'
import type { Editor } from '@src/lib/editors/registry/contract'

type Solid = Extract<KclValueView, { type: 'Solid' }>['value']

// A sweep and its source region can share the engine ID. Select the body
// artifact, just as the Bodies list does.
function collect(value: KclValueView | undefined, solids: Map<string, Solid>) {
  if (value?.type === 'Solid') solids.set(value.value.artifactId, value.value)
  if (value?.type === 'HomArray' || value?.type === 'Tuple') {
    for (const item of value.value) collect(item, solids)
  }
}

// Grouping a cut in another array must not hide a split. Count outputs
// before deduplicating the same body reached via different variables.
function outputCount(value: KclValueView): number {
  if (value.type !== 'HomArray' && value.type !== 'Tuple') return 1
  return value.value.reduce((sum, item) => sum + outputCount(item), 0)
}

export function matchBodies(
  report: BillOfMaterials,
  variables: VariableMap,
  live: { has(id: string): boolean },
  graph?: ArtifactGraph
) {
  const owners = new Map<string, BomPart>()
  const ambiguous = new Set<BomPart>()
  const rows = new Map<BomPart, Map<string, Solid>>()
  for (const part of report.parts) {
    const solids = new Map<string, Solid>()
    for (const { name, count } of [
      ...part.bindings,
      ...(part.cutResults ?? []),
    ]) {
      // A pipe need not name its intermediate cut. Check the number of
      // outputs of each bound expression, not just the overall row.
      const value = variables[name]
      if (value && outputCount(value) !== count) ambiguous.add(part)
    }
    for (const { name } of part.bindings) collect(variables[name], solids)
    let bodyCount = 0
    for (const [id, solid] of solids) {
      // Merged sweeps can share one engine body despite distinct artifact
      // IDs. Neither identity can safely belong to two different rows.
      for (const key of [id, solid.id]) {
        const owner = owners.get(key)
        if (owner && owner !== part) ambiguous.add(owner).add(part)
        else owners.set(key, part)
      }
      // The import can still reference a consumed body after a boolean cut.
      const body = graph?.get(id)
      if (live.has(id) || (body?.type === 'compositeSolid' && !body.consumed))
        bodyCount++
      if (!live.has(id)) solids.delete(id)
    }
    // A cut may split one input into several bodies. A source-only
    // estimate cannot predict that split or its effect on later copies.
    if (part.quantity !== null && bodyCount > part.quantity) ambiguous.add(part)
    // The first binding is the import. Whole-file modules may expose only
    // their copies, whose body count can coincidentally match the quantity.
    const seed = part.bindings[0]
    if (
      seed &&
      variables[seed.name]?.type === 'Solid' &&
      solids.size === part.quantity
    )
      rows.set(part, solids)
  }
  if (!ambiguous.size) return { matches: rows, report }
  for (const part of ambiguous) rows.delete(part)
  const parts = report.parts.map((part) =>
    ambiguous.has(part) ? { ...part, quantity: null } : part
  )
  return { matches: rows, report: { parts, total: null } }
}

function currentScene(view: ModelingViewContext | undefined, editor: Editor) {
  if (
    !view ||
    view.executor.editor !== editor ||
    editor.signal.aborted ||
    view.preview?.value
  )
    return
  const scene = view.session.resource.value
  const state = view.viewExecution.state.value
  const output = view.executor.output.value
  if (
    !scene ||
    state.running ||
    state.stale ||
    state.error ||
    !state.result ||
    scene.runtime.executing.value ||
    scene.runtime.failed.value ||
    output.contents !== editor.contents.value ||
    output.src !== (editor.src.value ?? '')
  )
    return
  return scene.selection.model.value ?? undefined
}

function canSelect(view: ModelingViewContext) {
  const selection = view.session.resource.value?.selection
  return (
    !!view.selectEntities &&
    selection?.pickingEnabled.value &&
    !selection.dialogOpen.value &&
    view.interactions.active.value?.id !== 'kcl.sketch'
  )
}

export function selectableBodies(graph: ArtifactGraph) {
  const bodies = getBodiesFromArtifactGraph(graph)
  // Pattern expansion can reintroduce a consumed seed. A boolean result
  // has no reliable sweep reference, so keep its file link only.
  for (const body of graph.values()) {
    if (body.type === 'compositeSolid') {
      bodies.delete(body.id)
      // Pattern copies can be consumed without having their own graph entry.
      for (const id of [...body.solidIds, ...body.toolIds]) bodies.delete(id)
    }
    if (body.type === 'sweep' && body.consumed) bodies.delete(body.id)
  }
  return bodies
}

// Pattern instances share their seed's topology. The pattern owns the copy
// faces collectively, so use them only when the row owns the whole set.
export function rowReferences(
  ids: ReadonlySet<string>,
  live: ReturnType<typeof selectableBodies>
) {
  const references: EntityReference[] = []
  const remaining = new Set(ids)
  for (const id of ids) {
    if (!remaining.has(id)) continue
    const body = live.get(id)
    if (!body) return
    if (body.type === 'pattern' && body.copyIds.includes(id)) {
      if (
        !body.copyFaceIds.length ||
        !body.copyIds.every((copy) => ids.has(copy))
      )
        return
      for (const face_id of body.copyFaceIds)
        references.push({ type: 'face', face_id })
      for (const copy of body.copyIds) remaining.delete(copy)
    } else {
      // As in the Bodies list, a seed or cloned sweep is selected by its
      // body artifact. The underlying path can share the engine entity ID.
      const reference = artifactToEntityRef(
        body.type === 'pattern' ? 'sweep' : body.type,
        id
      )
      if (!reference) return
      references.push(reference)
    }
  }
  return references
}

export function rowIsSelected(
  solids: ReadonlyMap<string, Solid>,
  references: readonly EntityReference[],
  graph: ArtifactGraph,
  selected: ReadonlySet<string>
) {
  for (const solid of solids.values()) {
    if (selected.has(solid.id) || selected.has(solid.artifactId)) return true
  }
  // Pattern copies inherit the seed's cap and surface IDs. Only consult
  // those on original bodies. Copies have explicit face references above.
  return references.some((ref) => {
    if (ref.type === 'face') return selected.has(ref.face_id)
    if (ref.type !== 'solid3d') return false
    const solid = solids.get(ref.solid3d_id)
    if (!solid) return false
    const sweep = graph.get(solid.artifactId)
    return (
      (sweep?.type === 'sweep' &&
        sweep.surfaceIds.some((id) => selected.has(id))) ||
      (solid.startCapId && selected.has(solid.startCapId)) ||
      (solid.endCapId && selected.has(solid.endCapId)) ||
      solid.value.some((surface) => selected.has(surface.faceId))
    )
  })
}

export type RowSelection = { selected: boolean; select: () => void }

export function linkReport(
  source: SourceReport,
  editor: Editor,
  getModeling: () => ModelingViewContext | undefined
) {
  const view = getModeling()
  const model = currentScene(view, editor)
  const scene = view?.session.resource.value
  if (!model || !scene || !view) return { report: source }
  const { variables, artifactGraph } = scene.runtime.state.value
  const resolved =
    source.resolve?.((name) => {
      const type = variables[name]?.type
      if (type === 'Solid') return 'geometry'
      if (type === 'Number' || type === 'String' || type === 'Bool')
        return 'scalar'
      return undefined
    }) ?? source
  const live = selectableBodies(artifactGraph)
  const { report, matches } = matchBodies(
    resolved,
    variables,
    live,
    artifactGraph
  )
  if (!canSelect(view)) return { report }
  const selected = new Set<string>()
  for (const item of view.selection.items.value) {
    if (item.kind !== 'model' || item.value.model !== model) continue
    const ref = item.value.reference
    if (ref.type === 'solid3d') selected.add(ref.solid3d_id)
    if (ref.type === 'face') selected.add(ref.face_id)
  }
  const actions = new Map<BomPart, RowSelection>()
  for (const [part, solids] of matches) {
    const references = rowReferences(new Set(solids.keys()), live)
    if (!references) continue
    const active = rowIsSelected(solids, references, artifactGraph, selected)
    actions.set(part, {
      selected: active,
      select: () => {
        if (
          getModeling() === view &&
          currentScene(view, editor) === model &&
          canSelect(view)
        )
          view.selectEntities?.(
            references.map((reference) => ({ reference, model }))
          )
      },
    })
  }
  return { report, selections: actions }
}
