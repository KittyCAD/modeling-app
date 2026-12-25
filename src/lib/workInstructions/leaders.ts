import type { Item } from '@src/lib/workInstructions/motion'
import type { Vector3 } from 'three'

type Point = { x: number; y: number }
type Label = { start: Point; center: Point; number: number; radius: number }
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
const cross = (p: Point, q: Point, r: Point) =>
  (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x)
function touches(p: Point, q: Point, r: Point, s: Point) {
  return (
    cross(p, q, r) * cross(p, q, s) < 0 && cross(r, s, p) * cross(r, s, q) < 0
  )
}

const directions = [
  -1.93,
  -1.22,
  1.22,
  1.93,
  -2.6,
  -0.5,
  0.5,
  2.6,
  Math.PI,
  0,
  -1.57,
  1.57,
]
export interface Projected {
  item: Item
  points: Point[]
  center: Point
  half: Point
}

// Use the extreme projected vertex in each candidate direction. A leader
// stays attached to the silhouette even on a curved or concave part.
export function projectItem(
  item: Item,
  right: Vector3,
  up: Vector3,
  origin: Point,
  scale: number,
  spread: number
): Projected {
  const a = item.part.positions,
    move = item.move
  const dx = origin.x + spread * scale * move.dot(right),
    dy = origin.y - spread * scale * move.dot(up)
  const left = Infinity
  let x0 = left,
    x1 = -left,
    y0 = left,
    y1 = -left
  const vectors = directions.map((t) => ({ x: Math.cos(t), y: Math.sin(t) }))
  const points = vectors.map(() => ({ score: -Infinity, x: 0, y: 0 }))
  for (let i = 0; i < a.length; i += 3) {
    const x =
      dx + scale * (a[i] * right.x + a[i + 1] * right.y + a[i + 2] * right.z)
    const y = dy - scale * (a[i] * up.x + a[i + 1] * up.y + a[i + 2] * up.z)
    x0 = Math.min(x0, x)
    x1 = Math.max(x1, x)
    y0 = Math.min(y0, y)
    y1 = Math.max(y1, y)
    for (let n = 0; n < vectors.length; n++) {
      const score = vectors[n].x * x + vectors[n].y * y
      if (score > points[n].score) {
        points[n] = { score, x, y }
      }
    }
  }
  return {
    item,
    points,
    center: { x: (x0 + x1) / 2, y: (y0 + y1) / 2 },
    half: { x: (x1 - x0) / 2, y: (y1 - y0) / 2 },
  }
}

export function arrangeLabels(
  parts: Projected[],
  width: number,
  height: number
): Label[] {
  const labels: Label[] = []
  const unit = Math.min(width / 1200, height / 675)
  const r = unit * 12.5
  const order = [...parts].sort((a, b) => a.center.x - b.center.x)
  for (const part of order) {
    let score = Infinity
    let best: Label | undefined
    for (let n = 0; n < directions.length; n++) {
      const start = part.points[n]
      const angle = directions[n]
      for (const length of [55, 78, 102, 134, 37]) {
        let penalty = n * 2 + Math.abs(length - 55) / 3
        const center = {
          x: start.x + Math.cos(angle) * length * unit,
          y: start.y + Math.sin(angle) * length * unit,
        }
        if (
          center.x < r + 5 ||
          center.x > width - r - 5 ||
          center.y < r + 5 ||
          center.y > height - r - 5
        ) {
          continue
        }
        for (const label of labels) {
          if (distance(center, label.center) < r * 2.4) {
            penalty += 10000
          }
          if (touches(start, center, label.start, label.center)) {
            penalty += 150
          }
          const d =
            Math.abs(cross(start, center, label.center)) /
            distance(start, center)
          if (
            d < r * 1.2 &&
            distance(center, label.center) < distance(start, center)
          ) {
            penalty += 80
          }
        }
        for (const other of parts) {
          const px = Math.abs(center.x - other.center.x) - other.half.x
          const py = Math.abs(center.y - other.center.y) - other.half.y
          if (Math.max(px, py) < r * 1.2) {
            penalty += 100
          }
          if (other === part) {
            continue
          }
          for (const t of [0.2, 0.55, 0.8]) {
            const x = start.x + (center.x - start.x) * t,
              y = start.y + (center.y - start.y) * t
            if (
              Math.abs(x - other.center.x) < other.half.x * 0.92 &&
              Math.abs(y - other.center.y) < other.half.y * 0.92
            ) {
              penalty += 9
            }
          }
        }
        if (penalty < score) {
          score = penalty
          best = { start, center, number: part.item.number, radius: r }
        }
      }
    }
    if (best && score < 10000) {
      labels.push(best)
    }
  }
  return labels
}
export function drawLeaders(
  ctx: CanvasRenderingContext2D,
  labels: Label[],
  progress: number,
  blueprint: boolean,
  stagger = false
) {
  if (progress <= 0) {
    return
  }
  ctx.save()
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.strokeStyle = blueprint ? '#f0faff' : '#304967'
  ctx.fillStyle = blueprint ? '#f0faff' : '#23374c'
  ctx.lineCap = 'round'
  for (const [i, { start, center, radius, number }] of labels.entries()) {
    const t = stagger
      ? Math.min(
          1,
          (progress - (0.7 * i) / Math.max(1, labels.length - 1)) / 0.3
        )
      : progress
    if (t <= 0) {
      continue
    }
    const length = distance(start, center)
    const frac = Math.min(1, t * 1.6) * (1 - radius / length)
    ctx.lineWidth = radius * 0.075
    ctx.beginPath()
    ctx.moveTo(start.x, start.y)
    ctx.lineTo(
      start.x + (center.x - start.x) * frac,
      start.y + (center.y - start.y) * frac
    )
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(start.x, start.y, radius * 0.108, 0, Math.PI * 2)
    ctx.fill()
    if (t <= 0.58) {
      continue
    }
    ctx.save()
    ctx.globalAlpha = Math.min(1, (t - 0.58) / 0.35)
    ctx.beginPath()
    ctx.arc(center.x, center.y, radius, 0, Math.PI * 2)
    ctx.fillStyle = blueprint ? '#1937c7' : '#f6f9ff'
    ctx.fill()
    ctx.stroke()
    ctx.fillStyle = blueprint ? '#f0faff' : '#23374c'
    ctx.font = `500 ${(number >= 100 ? 0.83 : 1.05) * radius}px Inter, system-ui, sans-serif`
    ctx.fillText(String(number), center.x, center.y + radius * 0.05)
    ctx.restore()
  }
  ctx.restore()
}
