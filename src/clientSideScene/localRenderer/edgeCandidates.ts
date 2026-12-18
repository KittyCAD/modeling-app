export type NativeSelectionBody = {
  bodyId: string
  faces: string[]
  edges: [
    id: string,
    start: number | null,
    end: number | null,
    sideFaces: number[],
  ][]
}

export type EdgeCandidateQuery = {
  sideFaces: readonly [readonly string[], readonly string[]]
  endFaces?: readonly (readonly string[])[]
}

export type EdgeCandidates =
  | {
      order: 'native'
      edges: { owner: string; id: string; primitiveIndex: number }[]
    }
  | {
      order: 'unverified'
      edges: { owner: string; id: string }[]
    }

/**
 * Match face sets on one live body. The exporter lists edges in the same
 * order as Engine's primitive indices. The query's index is a rank in the
 * returned list after filtering, distinct from each edge's primitive index.
 */
export function matchNativeEdgeCandidates(
  body: NativeSelectionBody,
  { sideFaces, endFaces = [] }: EdgeCandidateQuery
): EdgeCandidates | undefined {
  const faceIndices = new Map(body.faces.map((id, index) => [id, index]))
  if (faceIndices.size !== body.faces.length) return
  const groups: Set<number>[] = []
  for (const group of [...sideFaces, ...endFaces]) {
    const indices = new Set<number>()
    for (const id of group) {
      const index = faceIndices.get(id)
      if (index === undefined) return
      indices.add(index)
    }
    groups.push(indices)
  }

  const ids = new Set<string>()
  const endpointFaces = new Map<number, Set<number>>()
  for (const [id, start, end, incident] of body.edges) {
    if (!id || ids.has(id) || incident.some((index) => !body.faces[index]))
      return
    ids.add(id)
    if (!endFaces.length) continue
    for (const vertex of [start, end]) {
      if (vertex === null) continue
      if (!Number.isSafeInteger(vertex) || vertex < 0) return
      const faces = endpointFaces.get(vertex) ?? new Set<number>()
      for (const face of incident) faces.add(face)
      endpointFaces.set(vertex, faces)
    }
  }

  const [left, right, ...stops] = groups
  const edges = body.edges.flatMap(([id, start, end, incident], index) => {
    // An edge must join two distinct side faces, even when the groups overlap.
    if (
      !incident.some(
        (a) => left.has(a) && incident.some((b) => b !== a && right.has(b))
      )
    ) {
      return []
    }

    const atStart = start === null ? undefined : endpointFaces.get(start)
    const atEnd = end === null ? undefined : endpointFaces.get(end)
    if (
      !stops.every((stop) =>
        [...stop].some((face) => atStart?.has(face) || atEnd?.has(face))
      )
    ) {
      return []
    }
    return [{ owner: body.bodyId, id, primitiveIndex: index }]
  })
  return { order: 'native', edges }
}

/** Find distinct face pairs that share an edge in the exported topology. */
export function adjacentFaceIds(
  body: NativeSelectionBody,
  faceId: string
): string[] {
  const faceIndex = body.faces.indexOf(faceId)
  if (faceIndex < 0) return []
  const neighbours = new Set<string>()
  for (const [, , , sides] of body.edges) {
    if (!sides.includes(faceIndex)) continue
    for (const index of sides) {
      const neighbour = body.faces[index]
      if (neighbour && index !== faceIndex) neighbours.add(neighbour)
    }
  }
  return [...neighbours]
}

export function edgeEndpointFaceIds(
  body: NativeSelectionBody,
  id: string
): string[] {
  const picked = body.edges.find(([edgeId]) => edgeId === id)
  if (!picked) {
    return []
  }
  const [, start, end, sides] = picked
  const vertices = new Set([start, end])
  vertices.delete(null)
  const faces = new Set<string>()
  for (const [, start, end, incident] of body.edges) {
    if (vertices.has(start) || vertices.has(end)) {
      for (const face of incident) {
        if (!sides.includes(face) && body.faces[face]) {
          faces.add(body.faces[face])
        }
      }
    }
  }
  return [...faces]
}
