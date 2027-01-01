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
  // A cut face often has hundreds of short, straight cubic spans.
  // Keep their exact endpoints instead of resampling every span.
  const a = g.controlPoints[0],
    b = g.controlPoints[g.controlPoints.length - 1]
  const dx = b[0] - a[0],
    dy = b[1] - a[1]
  const length = Math.hypot(dx, dy)
  if (
    length > 0 &&
    g.weights.every((w) => w > 0) &&
    g.controlPoints.every(([x, y]) => {
      const distance = ((x - a[0]) * dx + (y - a[1]) * dy) / length
      return (
        distance >= -1e-8 &&
        distance <= length + 1e-8 &&
        Math.abs((x - a[0]) * dy - (y - a[1]) * dx) <= 1e-8 * length
      )
    })
  )
    return [a, b]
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
    // A trim fragment can be shorter than the join tolerance. Prefer
    // the closest endpoint, or the next edge may skip over that fragment.
    let index = -1,
      best = 0.001,
      reverse = false
    for (const [i, edge] of edges.entries()) {
      if (!edge?.length) return ''
      const start = dist(p, edge[0]),
        end = dist(p, edge[edge.length - 1])
      if (Math.min(start, end) < best) {
        best = Math.min(start, end)
        index = i
        reverse = end < start
      }
    }
    if (index < 0) return ''
    const [next] = edges.splice(index, 1)
    loop.push(...(reverse ? [...next].reverse() : next))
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
    loops,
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

// MBD's vector font appends Symbol::QuarterSpace (237) to prefix text.
// A browser would render the font code as an accented character.
export function annotationText(text: string) {
  return text.replace(/\u00ed$/, '')
}

// Flatness in the engine's drafting font is a boxed symbol (184) followed
// by an underlined numeric tolerance. Keep its precision, including zeros.
export function flatnessTolerance(text: string) {
  const value = /^\{\u00b8_\|([.0-9\u0060\u005c]+)\}$/
    .exec(text)?.[1]
    ?.replace(/[\u0060\u005c]/g, '')
  if (!value || !/^(?:\d+\.?\d*|\.\d+)$/.test(value)) return
  return value.startsWith('.') ? '0' + value : value
}

// Use two rows for assemblies. Preserve the projected anchor and the side
// chosen in KCL. Keep single annotations and linear dimensions in place.
export function positionLabels(
  view: ProjectionView,
  shape: { cx: number; cy: number; w: number; h: number },
  scale: number
) {
  const marks = (view.annotations ?? []).map((mark) => ({
    ...mark,
    text: annotationText(mark.text),
    x: (mark.label[0] - shape.cx) * scale,
    y: (shape.cy - mark.label[1]) * scale,
    row: 0,
  }))
  if (!view.sectionLoops?.length || marks.length < 2) return marks
  for (const sign of [-1, 1]) {
    const entries = marks
      .filter((m) => !m.secondTip && (m.label[1] >= m.tip[1] ? -1 : 1) === sign)
      .sort((a, b) => a.tip[0] - b.tip[0] || a.x - b.x)
    const widths = entries.map((m) => Math.max(72, m.text.length * 8.4 + 16))
    const span = Math.max(
      shape.w * scale + 62,
      widths.reduce((sum, w) => sum + w, 0)
    )
    let left = -span / 2
    let free = span - widths.reduce((sum, w) => sum + w, 0)
    for (const [i, m] of entries.entries()) {
      const center = left + widths[i] / 2
      const extra = Math.max(0, Math.min(free, m.x - center))
      m.x = center + extra
      m.y = sign * ((shape.h * scale) / 2 + 10)
      m.row = sign
      left += extra + widths[i]
      free -= extra
    }
  }
  return marks
}
