import { Vector3, Triangle } from 'three'
import type { PassSettings, Planner } from '@src/lib/cam/planner'

/** FaceMap from zoo-manufacturing-types. Indices belong to one import.
 * KCL references must resolve by UUID within the corresponding execution. */
export interface FaceMap {
  id: number
  uuid: string | null
}
export interface PlanarFace {
  identity: FaceMap
  vertices: Vector3[]
  normal: Vector3
}
export function planarFace(
  identity: FaceMap,
  vertices: Vector3[]
): PlanarFace | Error {
  const normal = new Vector3()
  for (let i = 0; i + 2 < vertices.length; i += 3) {
    Triangle.getNormal(vertices[i], vertices[i + 1], vertices[i + 2], normal)
    if (normal.lengthSq() > 0) break
  }
  const delta = new Vector3()
  if (
    !normal.lengthSq() ||
    vertices.some(
      (p) => Math.abs(normal.dot(delta.subVectors(p, vertices[0]))) > 0.0001
    )
  )
    return new Error('Select a flat face for facing.')
  return { identity, vertices, normal }
}
export interface FacingSettings extends PassSettings {
  direction: [number, number, number]
}

export function initialDirection({
  normal,
}: PlanarFace): FacingSettings['direction'] {
  return Math.abs(normal.y) < 0.9 ? [0, 1, 0] : [1, 0, 0]
}

/** Both sources supply resolved triangles. The planner operates on the
 * selected face's rectangular envelope in a local XY frame, in mm. */
export function executeFacing(
  face: PlanarFace,
  settings: FacingSettings,
  planner: Planner
) {
  const { normal, vertices } = face
  const y = new Vector3(...settings.direction).projectOnPlane(normal)
  if (!(y.lengthSq() > 1e-12) || !Number.isFinite(y.lengthSq()))
    return new Error('Choose a direction along the face.')
  y.normalize()
  const x = y.clone().cross(normal)
  const origin = vertices[0].clone()
  let left = 0,
    right = 0,
    bottom = 0,
    top = 0
  const delta = new Vector3()
  for (const point of vertices) {
    delta.subVectors(point, origin)
    const u = delta.dot(x),
      v = delta.dot(y)
    left = Math.min(left, u)
    right = Math.max(right, u)
    bottom = Math.min(bottom, v)
    top = Math.max(top, v)
  }
  origin.addScaledVector(x, left).addScaledVector(y, bottom)
  const width = right - left
  const height = top - bottom
  const started = performance.now()
  const moves = planner(width, height, settings)
  const elapsedMs = performance.now() - started
  if (moves instanceof Error) return moves
  const positions: Vector3[] = [],
    distances: number[] = []
  const ends: number[] = []
  let length = 0
  function append(u: number, v: number) {
    const p = origin.clone().addScaledVector(x, u).addScaledVector(y, v)
    const previous = positions.at(-1)
    if (previous) length += previous.distanceTo(p)
    positions.push(p)
    distances.push(length)
  }
  for (const [i, move] of moves.entries()) {
    if (move.kind === 'cw' || move.kind === 'ccw') {
      const start = moves[i - 1]
      const cx = (start.x + move.x) / 2,
        cy = (start.y + move.y) / 2
      const dx = start.x - cx,
        dy = start.y - cy
      for (let j = 1; j < 24; j++) {
        const angle = ((move.kind === 'cw' ? -1 : 1) * Math.PI * j) / 24
        append(
          cx + dx * Math.cos(angle) - dy * Math.sin(angle),
          cy + dx * Math.sin(angle) + dy * Math.cos(angle)
        )
      }
    }
    append(move.x, move.y)
    ends.push(positions.length - 1)
  }
  if (!(length > 0)) return new Error('No tool motion to preview.')
  // Keep planner records separate from the polyline used to draw arcs.
  const trace = {
    input: {
      width,
      height,
      diameter: settings.diameter,
      stepover: settings.stepover,
    },
    moves,
    elapsedMs,
    fractions: ends.map((index) => distances[index] / length),
    endpoints: ends.map((index) => positions[index]),
    bounds: [
      origin,
      origin.clone().addScaledVector(x, width),
      origin.clone().addScaledVector(x, width).addScaledVector(y, height),
      origin.clone().addScaledVector(y, height),
    ],
  }
  return {
    positions,
    distances,
    length,
    diameter: settings.diameter,
    normal,
    trace,
  }
}
export type Toolpath = Exclude<ReturnType<typeof executeFacing>, Error>
export function sample(path: Toolpath, fraction: number) {
  const distance = path.length * Math.min(1, Math.max(0, fraction))
  const end = path.distances.findIndex((d) => d >= distance)
  if (end <= 0) return { index: 0, point: path.positions[0] }
  const start = path.distances[end - 1]
  const ratio = (distance - start) / (path.distances[end] - start)
  return {
    index: end,
    point: path.positions[end - 1].clone().lerp(path.positions[end], ratio),
  }
}
