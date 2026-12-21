import type {
  KITTYCAD_GLTF_CURVE3D,
  KITTYCAD_GLTF_EDGE,
  KIITYCAD_GLTF_VERTEX,
} from '@src/clientSideScene/localRenderer/KITTYCAD_GLTF'
import {
  prepareNurbs,
  sampleEdge,
} from '@src/clientSideScene/localRenderer/sampleEdge'
import { Box3, Vector3 } from 'three'
import { calcNURBSDerivatives } from 'three/examples/jsm/curves/NURBSUtils.js'

type Geometry = { bounds: Box3; length: number }

export function toEnginePoint(point: Vector3): Vector3 {
  return new Vector3(point.x * 1000, -point.z * 1000, point.y * 1000)
}

// Engine exports trimmed circles in radians. Sampling chords shortens arcs
// and can miss axis extrema, especially on large or tilted circles.
function measureArc(
  circle: Extract<KITTYCAD_GLTF_CURVE3D, { type: 'circle' }>['circle'],
  [start, end]: [number, number]
): Geometry | undefined {
  const origin = new Vector3().fromArray(circle.origin ?? [0, 0, 0])
  const x = new Vector3().fromArray(circle.xAxis ?? [1, 0, 0])
  const y = new Vector3().fromArray(circle.yAxis ?? [0, 1, 0])
  const low = Math.min(start, end)
  const high = Math.max(start, end)
  const length = Math.abs(circle.radius) * (high - low) * 1000
  if (!Number.isFinite(length)) return undefined
  const bounds = new Box3()
  function include(angle: number) {
    const point = origin
      .clone()
      .addScaledVector(x, circle.radius * Math.cos(angle))
      .addScaledVector(y, circle.radius * Math.sin(angle))
    bounds.expandByPoint(toEnginePoint(point))
  }
  include(low)
  include(high)
  for (const axis of ['x', 'y', 'z'] as const) {
    // The derivative vanishes every half turn. Two consecutive roots
    // cover both extrema, even for a full circle crossing angle zero.
    const root = Math.atan2(y[axis], x[axis])
    const first = root + Math.ceil((low - root) / Math.PI) * Math.PI
    if (first <= high) include(first)
    if (first + Math.PI <= high) include(first + Math.PI)
  }
  if (
    ![...bounds.min.toArray(), ...bounds.max.toArray()].every(Number.isFinite)
  )
    return undefined
  return { length, bounds }
}

// Same embedded Gauss (7) and Kronrod (15) rule as engine curve.cpp.
// Each row is a nonnegative node, its Kronrod weight and its Gauss weight.
const quadrature = [
  [0, 0.209482141084728, 0.417959183673469],
  [0.207784955007898, 0.204432940075298, 0],
  [0.405845151377397, 0.190350578064785, 0.381830050505119],
  [0.586087235467691, 0.169004726639267, 0],
  [0.741531185599394, 0.140653259715525, 0.279705391489277],
  [0.864864423359769, 0.10479001032225, 0],
  [0.949107912342759, 0.063092092629979, 0.12948496616887],
  [0.991455371120813, 0.022935322010529, 0],
] as const

function integrateSpeed(
  speed: (t: number) => number,
  a: number,
  b: number,
  depth = 8
): number {
  const mid = (a + b) / 2
  const half = (b - a) / 2
  let gauss = 0
  let kronrod = 0
  for (const [node, k, g] of quadrature) {
    const offset = half * node
    const value =
      half *
      (node === 0 ? speed(mid) : speed(mid - offset) + speed(mid + offset))
    gauss += g * value
    kronrod += k * value
  }
  if (
    !Number.isFinite(kronrod) ||
    depth === 0 ||
    (200 * Math.abs(kronrod - gauss)) ** 1.5 < 1e-5
  )
    return kronrod
  return (
    integrateSpeed(speed, a, mid, depth - 1) +
    integrateSpeed(speed, mid, b, depth - 1)
  )
}

export function measureEdge(
  edge: KITTYCAD_GLTF_EDGE,
  curve: KITTYCAD_GLTF_CURVE3D,
  vertices: KIITYCAD_GLTF_VERTEX[]
): Geometry | undefined {
  if (curve.type === 'circle') return measureArc(curve.circle, edge.t)
  if (curve.type === 'line') {
    const points = sampleEdge(edge, curve, vertices)
    if (points instanceof Error) return undefined
    const [a, b] = points.map(toEnginePoint)
    return { bounds: new Box3().setFromPoints([a, b]), length: a.distanceTo(b) }
  }
  if (curve.type !== 'nurbs') return undefined
  const prepared = prepareNurbs(curve.nurbs, edge.t)
  if (prepared instanceof Error) return undefined
  const { degree, controls, knots } = prepared
  // Edge::getDistanceOnAxisTo asks the underlying curve for its box.
  // ON_NurbsCurve::GetBBox uses all control points, even for trimmed edges.
  const bounds = new Box3()
  for (const point of curve.nurbs.controlPoints)
    bounds.expandByPoint(toEnginePoint(new Vector3().fromArray(point)))
  let length = 0
  for (let i = degree; i < controls.length; i++) {
    const a = Math.max(knots[i], Math.min(...edge.t))
    const b = Math.min(knots[i + 1], Math.max(...edge.t))
    if (b <= a) continue
    // Three clones the supplied controls on each derivative evaluation.
    // Only degree + 1 controls contribute inside this knot span.
    const spanControls = controls.slice(i - degree, i + 1)
    const spanKnots = knots.slice(i - degree, i + degree + 2)
    length += integrateSpeed(
      (t) =>
        1000 *
        calcNURBSDerivatives(degree, spanKnots, spanControls, t, 1)[1].length(),
      a,
      b
    )
  }
  return Number.isFinite(length) ? { bounds, length } : undefined
}
