import type { EntityReference } from '@kittycad/lib'
import { computed, effect, signal, type Signal } from '@preact/signals-core'
import type {
  EditorSelectionLinks,
  EditorSelectionEndpoints,
} from '@src/lib/editors/selectionBridges/contract'
import {
  kclSelectionBridge,
  type CodeCorrespondenceEndpoint,
  type CorrespondenceExecution,
  type ModelingCorrespondenceEndpoint,
  type KclCorrespondenceEndpoints,
  type KclCorrespondenceStatus,
} from '@src/lib/kcl/correspondence/contract'
import type { SourceRange } from '@src/lang/wasm'
import {
  type ArtifactCorrespondence,
  createArtifactCorrespondence,
  resolvePickingCandidates,
} from '@src/lib/kcl/selection/correspondence'
import { entityReferenceKey } from '@src/lib/kcl/scene/entityReference'
import fsZds from '@src/lib/fs-zds'

interface CodeRegistration extends CodeCorrespondenceEndpoint {
  selection: Signal<ReturnType<typeof sourceSelection> | undefined>
}

const artifactQueries = new WeakMap<
  CorrespondenceExecution,
  ReturnType<typeof createArtifactCorrespondence>
>()

function queryFor(execution: CorrespondenceExecution) {
  const previous = artifactQueries.get(execution)
  if (previous) {
    return previous
  }
  const query = createArtifactCorrespondence(execution.state.artifactGraph)
  artifactQueries.set(execution, query)
  return query
}

/** A highlight and a dialog pick can use the same graph scan. A new text selection or execution starts a fresh lookup. */
function sourceSelection(ranges: readonly SourceRange[]) {
  const matches = new WeakMap<
    CorrespondenceExecution,
    { module: number; groups: ArtifactCorrespondence[][] }
  >()
  const lookup = (execution: CorrespondenceExecution, module: number) => {
    const previous = matches.get(execution)
    if (previous?.module === module) return previous.groups
    const query = queryFor(execution)
    const groups = ranges.map(([from, to]) => query.forCode([from, to, module]))
    matches.set(execution, { module, groups })
    return groups
  }
  return { ranges, lookup }
}

/**
 * Highlight related KCL and geometry in linked views. Only a selection the user
 * makes in Code can supply a dialog pick. Highlighting text never triggers one.
 */
export function createCorrespondenceBridge(routing: {
  links: EditorSelectionLinks
  registrations: EditorSelectionEndpoints
}) {
  const codes = signal<readonly CodeRegistration[]>([])
  const models = signal<readonly ModelingCorrespondenceEndpoint[]>([])
  const error = signal<Error | undefined>(undefined)
  let disposed = false
  let generation = 0
  const linked = (
    code: CodeRegistration,
    model: ModelingCorrespondenceEndpoint
  ) =>
    routing.links.connections.value.some(
      (link) =>
        link.bridgeId === kclSelectionBridge.id &&
        link.source.viewId === code.id &&
        link.target.viewId === model.id
    )
  const sourceModule = (
    code: CodeRegistration,
    run: CorrespondenceExecution
  ) => {
    const src = code.editor.src.value
    if (!src)
      return code.editor.contents.value === run.output.contents &&
        !run.output.src
        ? 0
        : undefined
    const normalized = fsZds.join(src)
    if (normalized === fsZds.join(run.output.src))
      return code.editor.contents.value === run.output.contents ? 0 : undefined
    const bytes = run.sources?.files.get(normalized)
    if (
      !bytes ||
      new TextDecoder().decode(bytes) !== code.editor.contents.value
    )
      return undefined
    const module = Object.entries(run.state.filenames).find(
      ([, path]) =>
        path?.type === 'Local' && fsZds.join(path.value) === normalized
    )
    return module ? Number(module[0]) : undefined
  }
  const projected = computed(() => {
    const codeRanges = new Map<symbol, SourceRange[]>()
    const geometry = new Map<
      symbol,
      {
        run: CorrespondenceExecution
        entities: EntityReference[]
      }
    >()
    for (const model of models.value) {
      const run = model.execution.value
      if (!run) continue
      const query = queryFor(run)
      const entities = new Map<string, EntityReference>()
      for (const code of codes.value) {
        if (!linked(code, model)) continue
        const module = sourceModule(code, run)
        if (module === undefined) continue
        const ranges = codeRanges.get(code.id) ?? []
        for (const item of model.selection.items.value) {
          if (item.kind === 'model' && item.value.model === run.model)
            ranges.push(
              ...query
                .forEntity(item.value.reference)
                .filter((item) => item.range[2] === module)
                .map((item) => item.range)
            )
          // TODO: Project native sketch solver source references here once an execution-qualified sketch correspondence endpoint is exposed.
        }
        codeRanges.set(code.id, ranges)
        // Native sketch interaction owns its surface and must not receive engine selection projections.
        if (model.interacting.value) continue
        const selection = code.selection.value
        if (!selection) continue
        for (const group of selection.lookup(run, module))
          for (const item of group) {
            const key = entityReferenceKey(item.entity)
            if (key) entities.set(key, item.entity)
          }
      }
      geometry.set(model.id, { run, entities: [...entities.values()] })
    }
    return { codeRanges, geometry, codes: codes.value, models: models.value }
  })
  const stop = effect(() => {
    const projection = projected.value
    const ticket = ++generation
    // CodeMirror cannot be dispatched from inside its update listener. Coalesce projections after the update completes.
    queueMicrotask(() => {
      if (disposed || ticket !== generation) return
      for (const code of projection.codes)
        code.decorate(projection.codeRanges.get(code.id) ?? [])
      for (const model of projection.models) {
        const geometry = projection.geometry.get(model.id)
        model.project(geometry?.run, geometry?.entities ?? [])
      }
    })
  })
  const cleanups = new Set<() => void>()
  const registrations: KclCorrespondenceEndpoints = {
    registerCode: (endpoint) => {
      if (disposed) return new Error('The correspondence owner closed.')
      const unregister = routing.registrations.register({
        viewId: endpoint.id,
        editorId: endpoint.editor.id,
        kind: kclSelectionBridge.sourceKind,
        enabled: endpoint.enabled,
      })
      if (unregister instanceof Error) return unregister
      const code: CodeRegistration = { ...endpoint, selection: signal() }
      codes.value = [...codes.peek(), code]
      let closed = false
      const dispose = () => {
        if (closed) return
        closed = true
        codes.value = codes.peek().filter((item) => item !== code)
        unregister()
        endpoint.decorate([])
        cleanups.delete(dispose)
      }
      cleanups.add(dispose)
      return {
        select: (ranges, options) => {
          if (closed || disposed) {
            return
          }
          code.selection.value = sourceSelection(ranges)
          error.value = undefined
          if (!options?.preview) {
            pickFromCode(code)
          }
        },
        commitSelection: () => {
          if (!closed) {
            pickFromCode(code)
          }
        },
        invalidate: () => {
          if (!closed) code.selection.value = undefined
        },
        dispose,
      }
    },
    registerModel: (endpoint) => {
      if (disposed) return new Error('The correspondence owner closed.')
      const unregister = routing.registrations.register({
        viewId: endpoint.id,
        editorId: endpoint.editorId,
        kind: kclSelectionBridge.targetKind,
        enabled: endpoint.enabled,
      })
      if (unregister instanceof Error) return unregister
      models.value = [...models.peek(), endpoint]
      let closed = false
      const dispose = () => {
        if (closed) return
        closed = true
        endpoint.project(undefined, [])
        models.value = models.peek().filter((item) => item !== endpoint)
        unregister()
        cleanups.delete(dispose)
      }
      cleanups.add(dispose)
      return dispose
    },
  }
  /** Only intentional Code selections enter this path. Decoration updates cannot echo into picking. */
  const pickFromCode = (code: CodeRegistration) => {
    const selection = code.selection.peek()
    if (disposed || !selection) {
      return
    }
    const targetId = routing.links.pickingTarget(kclSelectionBridge.id, code.id)
    const destination = models.peek().find((item) => item.id === targetId)
    if (!destination) return
    const run = destination.execution.peek()
    const argument = destination.pickingArgument.peek()
    if (!run) return
    const module = sourceModule(code, run)
    if (module === undefined) return
    if (!argument) {
      if (module === 0 && !destination.interacting.peek())
        destination.selectSource?.(selection.ranges)
      return
    }
    const candidates = resolvePickingCandidates(
      selection.lookup(run, module),
      argument.accepts,
      argument.multiple
    )
    if (candidates instanceof Error) {
      error.value = candidates
      return
    }
    error.value = destination.offer(run, candidates)
  }
  const service: KclCorrespondenceStatus = { error }
  return {
    service,
    registrations,
    dispose: () => {
      if (disposed) return
      disposed = true
      generation++
      stop()
      for (const cleanup of [...cleanups]) cleanup()
      codes.value = []
      models.value = []
    },
  }
}
