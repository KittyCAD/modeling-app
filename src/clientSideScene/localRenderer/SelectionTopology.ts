import type { EntityReference } from '@kittycad/lib'

type EdgeReference = Extract<EntityReference, { type: 'edge' }>

/** Origin in Engine coordinates and millimeters, followed by three unitless axes. */
export type NativeSketchFrame = [
  [number, number, number],
  [number, number, number],
  [number, number, number],
  [number, number, number],
]

export interface NativeSelectionBody {
  bodyId: string
  faces: string[]
  sketchFrames?: (NativeSketchFrame | null)[]
  faceEdges: number[][]
  edges: [
    id: string,
    start: number | null,
    end: number | null,
    sideFaces: number[],
  ][]
}

class SelectionBody {
  readonly faces: Map<string, number>
  readonly endpointFaces: Set<number>[]
  private readonly incidentEdges: Set<number>[]

  constructor(readonly data: NativeSelectionBody) {
    this.faces = new Map(data.faces.map((id, index) => [id, index]))
    const incident = new Map<number, Set<number>>()
    function record(vertex: number | null, sides: number[]) {
      if (vertex === null) {
        return
      }
      const faces = incident.get(vertex) ?? new Set()
      for (const face of sides) {
        faces.add(face)
      }
      incident.set(vertex, faces)
    }
    this.incidentEdges = data.faces.map(() => new Set<number>())
    data.edges.forEach(([, start, end, sides], index) => {
      record(start, sides)
      record(end, sides)
      for (const face of sides) {
        this.incidentEdges[face].add(index)
      }
    })
    this.endpointFaces = data.edges.map(([, start, end]) => {
      const startFaces = start === null ? [] : (incident.get(start) ?? [])
      const endFaces = end === null ? [] : (incident.get(end) ?? [])
      return new Set([...startFaces, ...endFaces])
    })
  }

  candidates(sides: number[]) {
    if (sides.length === 1) {
      // Single-face references use the first loop's trim order.
      return this.data.faceEdges[sides[0]] ?? []
    }
    // For two side faces the Engine intersects all loops, ordered by edge index.
    const first = this.incidentEdges[sides[0]]
    const second = this.incidentEdges[sides[1]]
    return first && second ? [...first].filter((edge) => second.has(edge)) : []
  }

  reference(index: number): EdgeReference | undefined {
    const sides = this.data.edges[index][3].slice(0, 2)
    if (!sides.length) {
      return
    }
    const candidates = this.candidates(sides)
    const rank = candidates.indexOf(index)
    if (rank < 0) {
      return
    }

    const possible = [...this.endpointFaces[index]].filter(
      (face) => !sides.includes(face)
    )
    let best: number[] | undefined
    function search(
      remaining: number[],
      faces: readonly Set<number>[],
      start: number,
      chosen: number[]
    ) {
      if (remaining.length === 1) {
        best = chosen
        return
      }
      for (
        let i = start;
        i < possible.length && (!best || chosen.length + 1 < best.length);
        i++
      ) {
        const face = possible[i]
        const filtered = remaining.filter((candidate) =>
          faces[candidate]?.has(face)
        )
        if (filtered.length < remaining.length) {
          search(filtered, faces, i + 1, [...chosen, face])
        }
      }
    }
    // Indistinguishable candidates require an index. Skip the subset search
    // when even applying every end face would leave another candidate.
    const matchesAll = candidates.filter((candidate) =>
      possible.every((face) => this.endpointFaces[candidate]?.has(face))
    )
    if (matchesAll.length === 1) {
      search(candidates, this.endpointFaces, 0, [])
    }

    return {
      type: 'edge',
      side_faces: sides.map((face) => this.data.faces[face]),
      ...(best?.length
        ? { end_faces: best.map((face) => this.data.faces[face]) }
        : {}),
      ...(best === undefined ? { index: rank } : {}),
      topology_fallback: {
        parent_id: this.data.bodyId,
        primitive_index: index,
      },
    }
  }

  resolve(reference: EdgeReference): string[] {
    const sides = reference.side_faces.map((id) => this.faces.get(id))
    if (!sides.length || sides.some((index) => index === undefined)) {
      return []
    }
    let candidates = this.candidates(sides as number[])
    for (const id of reference.end_faces ?? []) {
      const face = this.faces.get(id)
      if (face === undefined) {
        return []
      }
      candidates = candidates.filter((candidate) =>
        this.endpointFaces[candidate]?.has(face)
      )
      if (candidates.length <= 1) {
        break
      }
    }
    if (reference.index != null) {
      candidates = candidates.slice(reference.index, reference.index + 1)
    }
    return candidates.flatMap((index) => this.data.edges[index]?.[0] ?? [])
  }
}

type Primitive = {
  body: SelectionBody
  index: number
  type: 'face' | 'edge'
}

export class SelectionTopology {
  private readonly primitives = new Map<string, Primitive>()
  private readonly bodies = new Map<string, SelectionBody>()
  private readonly edgeReferences = new Map<string, EdgeReference | undefined>()

  constructor(bodies: NativeSelectionBody[]) {
    for (const data of bodies) {
      const body = new SelectionBody(data)
      this.bodies.set(data.bodyId, body)
      data.faces.forEach((id, index) => {
        this.primitives.set(id, { body, index, type: 'face' })
      })
      data.edges.forEach(([id], index) => {
        this.primitives.set(id, { body, index, type: 'edge' })
      })
    }
  }

  primitive(id: string) {
    const primitive = this.primitives.get(id)
    if (!primitive) {
      return
    }
    return {
      entity_type: primitive.type,
      parent_id: primitive.body.data.bodyId,
      primitive_index: primitive.index,
    }
  }

  reference(id: string): EntityReference | undefined {
    const primitive = this.primitives.get(id)
    if (primitive?.type === 'edge') {
      if (!this.edgeReferences.has(id)) {
        this.edgeReferences.set(id, primitive.body.reference(primitive.index))
      }
      return this.edgeReferences.get(id)
    }
    if (primitive?.type === 'face') {
      return {
        type: 'face',
        face_id: id,
        topology_fallback: {
          parent_id: primitive.body.data.bodyId,
          primitive_index: primitive.index,
        },
      }
    }
    if (this.bodies.has(id)) {
      return { type: 'solid3d', solid3d_id: id }
    }
  }

  resolveEdge(reference: EdgeReference): string[] {
    const body = this.primitives.get(reference.side_faces[0])?.body
    return body?.resolve(reference) ?? []
  }

  edgeId(bodyId: string, index: number) {
    return this.bodies.get(bodyId)?.data.edges[index]?.[0]
  }

  bodyFaces(id: string) {
    return this.bodies.get(id)?.data.faces
  }
}
