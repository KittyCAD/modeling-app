import { setSelectionFilter } from '@src/lib/selectionFilterUtils'
import type { EntityType } from '@kittycad/lib'
import { getFaceCodeRef, type CodeRef } from '@src/lang/std/artifactGraph'
import {
  artifactKey,
  uniqueArtifactsBySource,
} from '@src/lib/kcl/selection/artifactMatch'
import { artifactToEntityRef } from '@src/lang/queryAst'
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

interface SelectionOwner {
  results: Pick<
    MachineModelingOwner['results'],
    'artifactGraph' | 'artifactIndex'
  >
  fields: Pick<
    MachineModelingOwner['fields'],
    'selectionFilter' | 'engineCommandManager'
  >
  scene: Pick<MachineModelingOwner['scene'], 'runtime'>
  actor: Pick<MachineModelingOwner['actor'], 'idle' | 'selection' | 'select'>
}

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

/** Most picks have a direct source range. Derived geometry such as sweep
 * edges can inherit its ranges from other artifacts and has no index entry. */
function replayCandidates(
  owner: SelectionOwner,
  selections: RetainedSelection['graphSelections']
) {
  const starts = new Set<number>()
  for (const { artifactKey, start } of selections) {
    if (!artifactKey) continue
    if (start === undefined) return owner.results.artifactGraph.keys()
    starts.add(start)
  }
  const index = owner.results.artifactIndex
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
  owner: SelectionOwner
): RetainedSelection | undefined {
  if (!owner.actor.idle.peek()) return undefined
  const { graphSelections, otherSelections } = owner.actor.selection.peek()
  const sources = owner.scene.runtime.sources.peek()
  return {
    capture: sources && sourceCapture(sources),
    filter: owner.fields.selectionFilter.peek(),
    axes: otherSelections.filter((selection) => typeof selection === 'string'),
    defaultPlanes: otherSelections
      .filter(isDefaultPlaneSelection)
      .map(({ name }) => name),
    graphSelections: graphSelections.map(({ artifact, codeRef }) => ({
      codeRef,
      start: artifact && getFaceCodeRef(artifact)?.range[0],
      artifactKey: artifact
        ? artifactKey(owner.results.artifactGraph, artifact.id)
        : undefined,
    })),
  }
}

/** Restore only geometry that has one source match in the replayed snapshot. */
export function restoreModelingSelection(
  owner: SelectionOwner,
  retained: RetainedSelection
) {
  setSelectionFilter(owner.fields, [...retained.filter])
  if (
    !retained.graphSelections.length &&
    !retained.axes.length &&
    !retained.defaultPlanes.length
  )
    return
  const sources = owner.scene.runtime.sources.peek()
  if (!sources || sourceCapture(sources) !== retained.capture) return
  const graph = owner.results.artifactGraph
  const bySource = uniqueArtifactsBySource(
    graph,
    retained.graphSelections.map((pick) => pick.artifactKey),
    replayCandidates(owner, retained.graphSelections)
  )
  const graphSelections = retained.graphSelections.flatMap<Selection>(
    ({ artifactKey, codeRef }) => {
      const artifact = artifactKey && bySource.get(artifactKey)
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
  owner.actor.select({
    selectionType: 'completeSelection',
    selection: { graphSelections, otherSelections },
  })
}
