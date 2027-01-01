import type { ProjectionCurveGeometryView } from '@rust/kcl-lib/bindings/ProjectionCurveGeometryView'
import type { ProjectionFrameView } from '@rust/kcl-lib/bindings/ProjectionFrameView'
import type { ProjectionView } from '@rust/kcl-lib/bindings/ProjectionView'
import { Vector3, Vector4 } from 'three'
import { NURBSCurve } from 'three/examples/jsm/curves/NURBSCurve.js'

type Point = [number, number]
export function sample(g: ProjectionCurveGeometryView): Point[] {
  if (g.type === 'line') {
    return [g.start, g.end]
  }
  if (g.type === 'circularArc') {
    const turn = Math.PI * 2
    const direction = g.winding === 'cw' ? -1 : 1
    const angle =
      direction *
      (((((g.endAngle - g.startAngle) * direction) % turn) + turn) % turn ||
        turn)
    const steps = Math.max(2, Math.ceil(Math.abs(angle) * 32))
    return Array.from({ length: steps + 1 }, (_, i) => {
      const a = g.startAngle + (angle * i) / steps
      return [
        g.origin[0] + g.radius * Math.cos(a),
        g.origin[1] + g.radius * Math.sin(a),
      ]
    })
  }
  const points = g.controlPoints.map(
    ([x, y], i) => new Vector4(x, y, 0, g.weights[i] ?? 1)
  )
  const curve = new NURBSCurve(
    g.order - 1,
    g.knotVector,
    points,
    g.order - 1,
    points.length
  )
  return curve
    .getPoints(
      g.order === 2 && points.length === 2
        ? 1
        : Math.max(64, points.length * 12)
    )
    .map((p) => [p.x, p.y])
}

const dist = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1])
function loopPath(indices: number[], paths: Point[][]) {
  const edges = indices.map((index) => paths[index])
  const first = edges.shift()
  if (!first?.length) {
    return ''
  }
  const loop = [...first]
  // Trimmed edges may run in the opposite direction around a face.
  while (edges.length) {
    const p = loop[loop.length - 1]
    const i = edges.findIndex(
      (e) =>
        e?.length && Math.min(dist(p, e[0]), dist(p, e[e.length - 1])) < 0.001
    )
    if (i === -1) {
      return ''
    }
    const [next] = edges.splice(i, 1)
    loop.push(...(dist(p, next[0]) < 0.001 ? next : [...next].reverse()))
  }
  return dist(loop[0], loop[loop.length - 1]) < 0.001
    ? `M${loop.join('L')}Z`
    : ''
}
export function geometry(view: ProjectionView) {
  const curves = view.curves ?? []
  const paths = curves.map((c) => sample(c.geometry))
  let left = Infinity,
    right = -Infinity,
    bottom = Infinity,
    top = -Infinity
  for (const path of paths) {
    for (const [x, y] of path) {
      left = Math.min(x, left)
      right = Math.max(x, right)
      bottom = Math.min(y, bottom)
      top = Math.max(y, top)
    }
  }
  if (!Number.isFinite(left)) {
    return
  }
  const loops =
    view.sectionLoops?.map((indices) => loopPath(indices, paths)) ?? []
  return {
    cx: (left + right) / 2,
    cy: (bottom + top) / 2,
    w: right - left,
    h: top - bottom,
    hatch: loops.every(Boolean) ? loops.join('') : '',
    paths: paths.map((points, i) => ({
      d: `M${points.join('L')}`,
      hidden: curves[i].visibility === 'hidden',
    })),
  }
}

// Project the intersection of two perpendicular planes into the parent's
// coordinate system. Positive cut normal points toward the removed material.
export function cutLine(
  parent: ProjectionFrameView,
  cut: ProjectionFrameView,
  cx: number,
  cy: number
) {
  const normal = new Vector3(...cut.xAxis).cross(new Vector3(...cut.yAxis))
  const x = new Vector3(...parent.xAxis),
    y = new Vector3(...parent.yAxis)
  const nx = normal.dot(x),
    ny = normal.dot(y)
  if (Math.abs(Math.hypot(nx, ny) - 1) > 0.00001) {
    return
  }
  const delta = new Vector3(...cut.origin).sub(new Vector3(...parent.origin))
  const offset = normal.dot(delta) - cx * nx - cy * ny
  return {
    x: nx * offset,
    y: -ny * offset,
    angle: (Math.atan2(-ny, nx) * 180) / Math.PI,
  }
}
