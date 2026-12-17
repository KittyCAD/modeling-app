import type { EntityType } from '@kittycad/lib'
import { getCodeRefsByArtifactId } from '@src/lang/std/artifactGraph'
import type { CodeRef } from '@src/lang/std/artifactGraph'
import { artifactToEntityRef } from '@src/lang/queryAst'
import type { ArtifactGraph } from '@src/lang/wasm'
import type { MachineModelingOwner } from '@src/lib/kcl/machine/host'
import type { KclSourceSnapshot } from '@src/lib/kcl/execution/sources'
import type {
  Axis,
  NonCodeSelection,
  Selection,
} from '@src/machines/modelingSharedTypes'
import { defaultPlaneStrToKey, type DefaultPlaneStr } from '@src/lib/planes'
import { isDefaultPlaneSelection } from '@src/lib/selections'
import { isErr } from '@src/lib/trap'

interface RetainedSelection {
  sources: KclSourceSnapshot | undefined
  filter: readonly EntityType[]
  graphSelections: Array<{ codeRef?: CodeRef; artifactKey?: string }>
  axes: Axis[]
  defaultPlanes: DefaultPlaneStr[]
}

function artifactKey(graph: ArtifactGraph, id: string) {
  const artifact = graph.get(id)
  const refs = getCodeRefsByArtifactId(id, graph)
  if (artifact && refs?.length)
    return JSON.stringify([
      artifact.type,
      'subType' in artifact ? artifact.subType : undefined,
      refs.map(({ range }) => range),
    ])
}

function sameSources(before: KclSourceSnapshot, after: KclSourceSnapshot) {
  if (before.src !== after.src || before.files.size !== after.files.size)
    return false
  for (const [path, bytes] of before.files) {
    const replayed = after.files.get(path)
    if (
      !replayed ||
      bytes.length !== replayed.length ||
      bytes.some((byte, index) => byte !== replayed[index])
    )
      return false
  }
  return true
}

/** Retain source identities across a handoff. Engine IDs belong to the outgoing scene. */
export function captureModelingSelection(
  owner: MachineModelingOwner
): RetainedSelection | undefined {
  const state = owner.modelingSnapshot.peek()
  if (!state.matches('idle')) return undefined
  const { graphSelections, otherSelections } = state.context.selectionRanges
  return {
    sources: owner.scene.runtime.sources.peek(),
    filter: owner.model.selectionFilter.peek(),
    axes: otherSelections.filter((selection) => typeof selection === 'string'),
    defaultPlanes: otherSelections
      .filter(isDefaultPlaneSelection)
      .map(({ name }) => name),
    graphSelections: graphSelections.map(({ artifact, codeRef }) => ({
      codeRef,
      artifactKey: artifact
        ? artifactKey(owner.model.artifactGraph, artifact.id)
        : undefined,
    })),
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
  if (!sources || !retained.sources || !sameSources(retained.sources, sources))
    return
  const graph = owner.model.artifactGraph
  const requested = new Set(
    retained.graphSelections.map(({ artifactKey }) => artifactKey)
  )
  const bySource = new Map<string, string | null>()
  for (const id of graph.keys()) {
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
