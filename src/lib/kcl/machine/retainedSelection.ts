import type { EntityType } from '@kittycad/lib'
import {
  getCodeRefsByArtifactId,
  getFaceCodeRef,
} from '@src/lang/std/artifactGraph'
import type { CodeRef } from '@src/lang/std/artifactGraph'
import { artifactToEntityRef } from '@src/lang/queryAst'
import type { ArtifactGraph } from '@src/lang/wasm'
import type { MachineModelingOwner } from '@src/lib/kcl/machine/host'
import { sourceCapture } from '@src/lib/kcl/execution/sources'
import type {
  Axis,
  NonCodeSelection,
  Selection,
} from '@src/machines/modelingSharedTypes'
import { defaultPlaneStrToKey, type DefaultPlaneStr } from '@src/lib/planes'
import {
  findLastRangeStartingBefore,
  isDefaultPlaneSelection,
} from '@src/lib/selections'
import { isErr } from '@src/lib/trap'

interface RetainedSelection {
  capture: symbol | undefined
  filter: readonly EntityType[]
  graphSelections: Array<{
    codeRef?: CodeRef
    artifactKey?: string
    start?: number
  }>
  axes: Axis[]
  defaultPlanes: DefaultPlaneStr[]
}

export function artifactKey(graph: ArtifactGraph, id: string) {
  const artifact = graph.get(id)
  const refs = getCodeRefsByArtifactId(id, graph)
  if (artifact && refs?.length)
    return JSON.stringify([
      artifact.type,
      'subType' in artifact ? artifact.subType : undefined,
      refs.map(({ range }) => range),
    ])
}

/** Most picks have a direct source range. Derived geometry such as sweep
 * edges can inherit its ranges from other artifacts and has no index entry. */
function replayCandidates(
  owner: MachineModelingOwner,
  selections: RetainedSelection['graphSelections']
) {
  const starts = new Set<number>()
  for (const { artifactKey, start } of selections) {
    if (!artifactKey) continue
    if (start === undefined) return owner.model.artifactGraph.keys()
    starts.add(start)
  }
  const index = owner.model.artifactIndex
  const ids: string[] = []
  for (const start of starts) {
    // The search returns the first entry at the last offset strictly below its argument.
    let i = findLastRangeStartingBefore(index, start + 1)
    while (index[i]?.range[0] === start) {
      ids.push(index[i].entry.id)
      i++
    }
  }
  return ids
}

/** Retain source identities across a handoff. Engine IDs belong to the outgoing scene. */
export function captureModelingSelection(
  owner: MachineModelingOwner
): RetainedSelection | undefined {
  const state = owner.modelingSnapshot.peek()
  if (!state.matches('idle')) return undefined
  const { graphSelections, otherSelections } = state.context.selectionRanges
  const sources = owner.scene.runtime.sources.peek()
  return {
    capture: sources && sourceCapture(sources),
    filter: owner.model.selectionFilter.peek(),
    axes: otherSelections.filter((selection) => typeof selection === 'string'),
    defaultPlanes: otherSelections
      .filter(isDefaultPlaneSelection)
      .map(({ name }) => name),
    graphSelections: graphSelections.map(({ entityRef, codeRef, artifact }) => {
      const selected =
        artifact ??
        (entityRef?.type === 'solid3d'
          ? owner.model.artifactGraph.get(entityRef.solid3d_id)
          : undefined)
      return {
        codeRef,
        start: selected && getFaceCodeRef(selected)?.range[0],
        artifactKey: selected
          ? artifactKey(owner.model.artifactGraph, selected.id)
          : undefined,
      }
    }),
  }
}

/** Restore only geometry that has one source match in the replayed snapshot. */
export function restoreModelingSelection(
  owner: MachineModelingOwner,
  retained: RetainedSelection
) {
  owner.model.setSelectionFilter(
    [...retained.filter],
    owner.modelingSnapshot.peek().context.wasmInstance
  )
  if (
    !retained.graphSelections.length &&
    !retained.axes.length &&
    !retained.defaultPlanes.length
  )
    return
  const sources = owner.scene.runtime.sources.peek()
  if (!sources || sourceCapture(sources) !== retained.capture) return
  const graph = owner.model.artifactGraph
  const requested = new Set(
    retained.graphSelections.map(({ artifactKey }) => artifactKey)
  )
  const bySource = new Map<string, string | null>()
  for (const id of replayCandidates(owner, retained.graphSelections)) {
    const key = artifactKey(graph, id)
    if (!key || !requested.has(key)) continue
    bySource.set(key, bySource.has(key) ? null : id)
  }
  const graphSelections = retained.graphSelections.flatMap<Selection>(
    ({ artifactKey, codeRef }) => {
      const id = artifactKey && bySource.get(artifactKey)
      const artifact = id ? graph.get(id) : undefined
      if (!artifact) return codeRef ? [{ codeRef }] : []
      return [
        {
          artifact,
          codeRef,
          entityRef: artifactToEntityRef(
            artifact.type,
            artifact.id,
            artifact.type === 'segment' ? artifact.pathId : undefined
          ),
        },
      ]
    }
  )
  const defaultPlanes = owner.scene.runtime.state.peek().defaultPlanes
  const otherSelections: NonCodeSelection[] = [...retained.axes]
  for (const name of retained.defaultPlanes) {
    const key = defaultPlaneStrToKey(name)
    const id = !isErr(key) && defaultPlanes?.[key]
    if (id) otherSelections.push({ name, id })
  }
  if (!graphSelections.length && !otherSelections.length) return
  owner.actor.send({
    type: 'Set selection',
    data: {
      selectionType: 'completeSelection',
      selection: { graphSelections, otherSelections },
    },
  })
}
