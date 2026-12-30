import { getCodeRefsByArtifactId } from '@src/lang/std/artifactGraph'
import type { Artifact, ArtifactGraph, ArtifactId } from '@src/lang/wasm'

/** Engine IDs can change when the same source runs again. Both caps of an
 * extrusion share a range, so the subtype matters as much as the source. */
export function artifactKey(graph: ArtifactGraph, id: ArtifactId) {
  const artifact = graph.get(id)
  const refs = getCodeRefsByArtifactId(id, graph)
  if (artifact && refs?.length)
    return JSON.stringify([
      artifact.type,
      'subType' in artifact ? artifact.subType : undefined,
      refs.map(({ range }) => range),
    ])
}

// The caller establishes that the graphs describe the same source. A
// repeated key is ambiguous. Keep it marked even if a third match appears.
export function uniqueArtifactsBySource(
  graph: ArtifactGraph,
  keys: readonly (string | undefined)[],
  candidates: Iterable<ArtifactId> = graph.keys()
) {
  const requested = new Set(keys)
  const matches = new Map<string, Artifact | null>()
  for (const id of candidates) {
    const key = artifactKey(graph, id)
    if (!key || !requested.has(key)) continue
    const artifact = graph.get(id)
    if (artifact) matches.set(key, matches.has(key) ? null : artifact)
  }
  return matches
}

/** A sketch fork can retain an engine ID. If it changed, require one
 * source match before using the plane or solid as a sketch support. */
export function sketchArtifactId(
  id: ArtifactId,
  original: ArtifactGraph,
  fork: ArtifactGraph
) {
  if (fork.has(id)) return id
  const key = artifactKey(original, id)
  if (!key) return
  return uniqueArtifactsBySource(fork, [key]).get(key)?.id
}
