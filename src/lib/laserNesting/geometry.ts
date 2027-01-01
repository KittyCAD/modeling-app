export type XY = [number, number]
export type Loop = XY[]
export interface Box {
  left: number
  bottom: number
  right: number
  top: number
}
export interface Profile {
  key: string
  label: string
  thickness: number
  width: number
  height: number
  area: number
  loops: Loop[]
}
const tol = 1e-6
export function box(loops: Loop[]): Box {
  let left = Infinity,
    bottom = Infinity,
    right = -Infinity,
    top = -Infinity
  for (const loop of loops) {
    for (const [x, y] of loop) {
      left = Math.min(x, left)
      bottom = Math.min(y, bottom)
      right = Math.max(x, right)
      top = Math.max(y, top)
    }
  }
  return { left, bottom, right, top }
}
export function signed(loop: Loop) {
  let twice = 0
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    twice += loop[j][0] * loop[i][1] - loop[j][1] * loop[i][0]
  }
  return twice / 2
}
export const area = (loops: Loop[]) => loops.reduce((a, l) => a + signed(l), 0)
export const length = (loops: Loop[]) =>
  loops.reduce(
    (sum, l) =>
      sum +
      l.reduce((len, [x, y], i) => {
        const [x0, y0] = l[(i + 1) % l.length]
        return len + Math.hypot(x - x0, y - y0)
      }, 0),
    0
  )
export function contains(loop: Loop, [x, y]: XY) {
  let inside = false
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const [a, b] = loop[j],
      [c, d] = loop[i]
    if (b > y !== d > y && x < a + ((c - a) * (y - b)) / (d - b)) {
      inside = !inside
    }
  }
  return inside
}
const side = (a: XY, b: XY, c: XY) =>
  (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])

function dist2(p: XY, a: XY, b: XY) {
  const x = b[0] - a[0],
    y = b[1] - a[1]
  const px = p[0] - a[0],
    py = p[1] - a[1]
  const t = Math.min(1, Math.max(0, (px * x + py * y) / (x * x + y * y || 1)))
  return (px - t * x) ** 2 + (py - t * y) ** 2
}

function near(a: XY, b: XY, c: XY, d: XY, space: number) {
  if (
    Math.min(a[0], b[0]) > Math.max(c[0], d[0]) + space ||
    Math.min(c[0], d[0]) > Math.max(a[0], b[0]) + space ||
    Math.min(a[1], b[1]) > Math.max(c[1], d[1]) + space ||
    Math.min(c[1], d[1]) > Math.max(a[1], b[1]) + space
  ) {
    return false
  }
  if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) {
    return true
  }
  const threshold = Math.max(tol, space - tol) ** 2
  return (
    dist2(c, a, b) < threshold ||
    dist2(d, a, b) < threshold ||
    dist2(a, c, d) < threshold ||
    dist2(b, c, d) < threshold
  )
}

function boundaries(a: Loop, b: Loop, gap: number) {
  for (let i = 0; i < a.length; i++) {
    for (let j = a === b ? i + 1 : 0; j < b.length; j++) {
      if (a === b && (j === i + 1 || (i === 0 && j === a.length - 1))) {
        continue
      }
      if (near(a[i], a[(i + 1) % a.length], b[j], b[(j + 1) % b.length], gap)) {
        return true
      }
    }
  }
  return false
}

// A profile is one closed outside contour with disjoint through holes.
export function valid(loops: Loop[]) {
  if (!loops.length || area(loops) <= tol) {
    return false
  }
  for (let i = 0; i < loops.length; i++) {
    const loop = loops[i]
    if (
      loop.length < 3 ||
      !loop.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y))
    ) {
      return false
    }
    if ((i === 0 ? 1 : -1) * signed(loop) <= tol || boundaries(loop, loop, 0)) {
      return false
    }
    if (i > 0 && !contains(loops[0], loop[0])) {
      return false
    }
    for (let j = 0; j < i; j++) {
      if (boundaries(loop, loops[j], 0)) {
        return false
      }
      if (
        j > 0 &&
        (contains(loop, loops[j][0]) || contains(loops[j], loop[0]))
      ) {
        return false
      }
    }
  }
  return true
}

export function conflicts(
  a: Loop[],
  b: Loop[],
  gap: number,
  allowInHoles = false
) {
  const inside = (loops: Loop[], p: XY) =>
    contains(loops[0], p) &&
    (!allowInHoles || !loops.slice(1).some((l) => contains(l, p)))
  if (inside(a, b[0][0]) || inside(b, a[0][0])) {
    return true
  }
  if (!allowInHoles) {
    return boundaries(a[0], b[0], gap)
  }
  for (const x of a) {
    for (const y of b) {
      if (boundaries(x, y, gap)) {
        return true
      }
    }
  }
  return false
}

export function translate(loops: Loop[], x: number, y: number): Loop[] {
  return loops.map((l) => l.map(([a, b]): XY => [a + x, b + y]))
}
export function quarterTurn(loops: Loop[]): Loop[] {
  const { top } = box(loops)
  return loops.map((l) => l.map(([x, y]): XY => [top - y, x]))
}
export function normalize(loops: Loop[]) {
  const { left, bottom } = box(loops)
  return translate(loops, -left, -bottom)
}

export function clean(loop: Loop): Loop {
  const keep = loop.slice()
  let removed = true
  while (removed && keep.length >= 3) {
    removed = false
    for (let i = keep.length - 1; i >= 0; i--) {
      const a = keep[(i + keep.length - 1) % keep.length]
      const p = keep[i],
        b = keep[(i + 1) % keep.length]
      if (dist2(p, a, b) < 1e-10) {
        keep.splice(i, 1)
        removed = true
        if (keep.length < 3) {
          break
        }
      }
    }
  }
  return keep
}

// Outside walks counterclockwise and holes clockwise. Moving each edge to
// its right expands stock-side profiles and shrinks the hole centerlines.
// Reject difficult corners and topology changes instead of losing a feature.
export function compensated(loops: Loop[], kerf: number): Loop[] | Error {
  if (!kerf) {
    return loops
  }
  const offset = kerf / 2
  const fail = new Error(
    'Kerf removes a feature or creates an invalid corner. Reduce kerf or use nominal contours.'
  )
  if (!Number.isFinite(kerf) || kerf < 0) {
    return fail
  }
  const output: Loop[] = []
  for (const loop of loops) {
    const shifted: Loop = []
    for (let i = 0; i < loop.length; i++) {
      const prev = loop[(i + loop.length - 1) % loop.length]
      const p = loop[i],
        next = loop[(i + 1) % loop.length]
      const dx = p[0] - prev[0],
        dy = p[1] - prev[1],
        ex = next[0] - p[0],
        ey = next[1] - p[1]
      const a = Math.hypot(dx, dy),
        b = Math.hypot(ex, ey)
      if (!a || !b) {
        return fail
      }
      const denom = 1 + (dx * ex + dy * ey) / (a * b)
      if (denom < 0.03) {
        return fail
      }
      const t = offset / denom
      shifted.push([p[0] + t * (dy / a + ey / b), p[1] - t * (dx / a + ex / b)])
    }
    for (let i = 0; i < loop.length; i++) {
      const j = (i + 1) % loop.length
      const dot =
        (shifted[j][0] - shifted[i][0]) * (loop[j][0] - loop[i][0]) +
        (shifted[j][1] - shifted[i][1]) * (loop[j][1] - loop[i][1])
      if (dot <= tol) {
        return fail
      }
    }
    output.push(shifted)
  }
  if (!valid(output)) {
    return fail
  }
  return output
}
