import type {
  GdtEdgeTarget,
  GdtLeaderPosition,
  GdtTarget,
} from '@rust/kcl-lib/bindings/Artifact'
import type {
  KITTYCAD_GLTF,
  KITTYCAD_GLTF_BREP,
  KITTYCAD_GLTF_EDGE,
} from '@src/clientSideScene/localRenderer/KITTYCAD_GLTF'
import { sampleEdge } from '@src/clientSideScene/localRenderer/sampleEdge'
import { isErr } from '@src/lib/trap'
import { isArray, isRecord } from '@src/lib/utils'
import { Vector3 } from 'three'

// Finds where an annotation attaches to its target. Other sources, such as
// points the engine reports, can implement this later.
export interface AttachmentResolver {
  // The point in glTF world space (meters, Y up), or undefined when this
  // resolver cannot place it.
  resolve(target: GdtTarget, position: GdtLeaderPosition): Vector3 | undefined
}

type PlanarFace = {
  origin: Vector3
  xAxis: Vector3
  yAxis: Vector3
  // The face's extent along xAxis and yAxis, from origin.
  min: [u: number, v: number]
  max: [u: number, v: number]
}

// Places annotations on the B-rep in the exported GLB: on planar faces, and on
// line and arc edges.
//
// The engine evaluates the face's surface at the given fraction of the
// surface's UV domain. The GLB does not include that domain, so this uses the
// face's boundary instead, projected onto the surface's axes. The two match
// when the surface was fitted to the face, and still match after a cut that
// leaves the face's extent, such as one that takes off a corner. They differ
// after a cut that shortens the face, such as a subtract across a whole side.
// TODO: Use the plane's UV domain once the engine's GLB export writes it
// (bridge/src/export.rs writes a plane as its origin and axes only). Until
// then, a distance to such a face shows a different value than the engine's,
// not only a leader in a different place.
export class BrepAttachmentResolver implements AttachmentResolver {
  private readonly faceIndices = new Map<string, number>()
  private readonly edgeIndices = new Map<string, number>()
  private readonly planarFaces = new Map<number, PlanarFace | undefined>()

  constructor(private readonly brep: KITTYCAD_GLTF_BREP) {
    brep.faces.forEach((face, index) => {
      const uuid = face.extras?.KITTYCAD?.uuid
      if (uuid) {
        this.faceIndices.set(uuid, index)
      }
    })
    brep.edges.forEach((edge, index) => {
      const uuid = edge.extras?.KITTYCAD?.uuid
      if (uuid) {
        this.edgeIndices.set(uuid, index)
      }
    })
  }

  static fromGltf(gltf: KITTYCAD_GLTF): BrepAttachmentResolver | undefined {
    const brep = gltf.userData.gltfExtensions?.KITTYCAD_boundary_representation
    return brep ? new BrepAttachmentResolver(brep) : undefined
  }

  resolve(target: GdtTarget, position: GdtLeaderPosition) {
    const edgeIndex =
      target.type === 'edge'
        ? this.specifiedEdge(target)
        : this.edgeIndices.get(target.id)
    if (edgeIndex !== undefined) {
      return edgePoint(this.brep, this.brep.edges[edgeIndex], position)
    }
    if (target.type !== 'entity') {
      return undefined
    }
    const faceIndex = this.faceIndices.get(target.id)
    const face =
      faceIndex === undefined ? undefined : this.planarFace(faceIndex)
    const fraction = surfaceFraction(position)
    if (face && fraction) {
      const u = face.min[0] + fraction[0] * (face.max[0] - face.min[0])
      const v = face.min[1] + fraction[1] * (face.max[1] - face.min[1])
      return face.origin
        .clone()
        .addScaledVector(face.xAxis, u)
        .addScaledVector(face.yAxis, v)
    }
    return undefined
  }

  // The edge two side faces share, when they share only one. The engine also
  // picks among several by end faces and index, in an order the GLB doesn't
  // record.
  private specifiedEdge({ sideFaces }: GdtEdgeTarget) {
    if (sideFaces.length !== 2) {
      return undefined
    }
    const [first, second] = sideFaces.map((id) => this.faceEdges(id))
    const shared = [...first].filter((edge) => second.has(edge))
    return shared.length === 1 ? shared[0] : undefined
  }

  private faceEdges(id: string) {
    const index = this.faceIndices.get(id)
    const face = index === undefined ? undefined : this.brep.faces[index]
    const edges = new Set<number>()
    for (const [loopIndex] of face?.loops ?? []) {
      for (const [edgeIndex] of this.brep.loops[loopIndex]?.edges ?? []) {
        edges.add(edgeIndex)
      }
    }
    return edges
  }

  private planarFace(index: number) {
    if (!this.planarFaces.has(index)) {
      this.planarFaces.set(index, computePlanarFace(this.brep, index))
    }
    return this.planarFaces.get(index)
  }
}

// mbdLeaderPosition on an edge: an arc's centre or a line's midpoint for the
// centroid, and the point at a fraction of its domain otherwise. Only the ends
// of other curves, which are its vertices.
function edgePoint(
  brep: KITTYCAD_GLTF_BREP,
  edge: KITTYCAD_GLTF_EDGE,
  position: GdtLeaderPosition
): Vector3 | undefined {
  const curve = brep.curves3D[edge.curve[0]]
  const start = edge.closed ? undefined : toVector(brep.vertices[edge.start])
  const end = edge.closed ? undefined : toVector(brep.vertices[edge.end])
  if (position.type === 'centroid') {
    if (curve?.type === 'circle') {
      return toVector(curve.circle.origin)
    }
    if (curve?.type === 'line' && start && end) {
      return start.lerp(end, 0.5)
    }
  }
  if (position.type === 'normalizedPos' && start && end) {
    const fraction = clamp01(position.x)
    if (curve?.type === 'line') {
      return start.lerp(end, fraction)
    }
    if (fraction === 0 || fraction === 1) {
      return fraction === 0 ? start : end
    }
  }
  return undefined
}

// Where on a face's UV domain the engine evaluates it. On a planar face,
// centroid and auto both use the middle.
function surfaceFraction(
  position: GdtLeaderPosition
): [u: number, v: number] | undefined {
  if (position.type === 'normalizedPos') {
    return [clamp01(position.x), clamp01(position.y)]
  }
  if (position.type === 'centroid' || position.type === 'auto') {
    return [0.5, 0.5]
  }
  // Step-from only applies to the far end of a dimension.
  return undefined
}

function clamp01(value: number) {
  return Math.min(Math.max(value, 0), 1)
}

// Export versions write a plane's axes as xAxis and yAxis or as axes.x and
// axes.y, and its origin as origin or point (see exportedFacePlane). A plane
// written as a normal and a point has no UV axes, so it can't be used.
function planeFrame(
  surface: unknown
): Pick<PlanarFace, 'origin' | 'xAxis' | 'yAxis'> | undefined {
  if (
    isRecord(surface) &&
    surface.type === 'plane' &&
    isRecord(surface.plane)
  ) {
    const { plane } = surface
    const axes = isRecord(plane.axes) ? plane.axes : undefined
    const origin = toVector(plane.origin ?? plane.point)
    const xAxis = toVector(plane.xAxis ?? axes?.x)
    const yAxis = toVector(plane.yAxis ?? axes?.y)
    if (origin && xAxis && yAxis && xAxis.lengthSq() && yAxis.lengthSq()) {
      return { origin, xAxis: xAxis.normalize(), yAxis: yAxis.normalize() }
    }
  }
  return undefined
}

function toVector(value: unknown): Vector3 | undefined {
  const [x, y, z] = isArray(value) && value.length === 3 ? value : []
  if (
    typeof x === 'number' &&
    typeof y === 'number' &&
    typeof z === 'number' &&
    [x, y, z].every(Number.isFinite)
  ) {
    return new Vector3(x, y, z)
  }
  return undefined
}

function computePlanarFace(
  brep: KITTYCAD_GLTF_BREP,
  index: number
): PlanarFace | undefined {
  const face = brep.faces[index]
  const frame = face && planeFrame(brep.surfaces[face.surface[0]])
  if (!frame) {
    return undefined
  }
  const { origin, xAxis, yAxis } = frame
  const min: [number, number] = [Infinity, Infinity]
  const max: [number, number] = [-Infinity, -Infinity]
  const offset = new Vector3()
  for (const [loopIndex] of face.loops) {
    for (const [edgeIndex] of brep.loops[loopIndex]?.edges ?? []) {
      const edge = brep.edges[edgeIndex]
      const curve = edge && brep.curves3D[edge.curve[0]]
      const points = curve ? sampleEdge(edge, curve, brep.vertices) : []
      if (isErr(points)) {
        continue
      }
      for (const point of points) {
        offset.subVectors(point, origin)
        const u = offset.dot(xAxis)
        const v = offset.dot(yAxis)
        min[0] = Math.min(min[0], u)
        min[1] = Math.min(min[1], v)
        max[0] = Math.max(max[0], u)
        max[1] = Math.max(max[1], v)
      }
    }
  }
  if (min[0] > max[0]) {
    return undefined
  }
  return { origin, xAxis, yAxis, min, max }
}
