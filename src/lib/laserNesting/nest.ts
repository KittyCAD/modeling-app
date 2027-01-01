import {
  area,
  box,
  compensated,
  conflicts,
  type Loop,
  length,
  normalize,
  type Profile,
  quarterTurn,
  translate,
  type XY,
} from '@src/lib/laserNesting/geometry'

export type Rotation = 'Free' | 'Grain locked' | 'Fixed'
export interface Stock {
  width: number
  height: number
  margin: number
  gap: number
  kerf: number
  rotation: Rotation
  inside: boolean
  material: string
}
export interface Order {
  profile: Profile
  quantity: number
}
export interface Cut {
  key: string
  label: string
  id: string
  ordinal: number
  x: number
  y: number
  width: number
  height: number
  rotation: number
  area: number
  loops: Loop[]
}
export interface Sheet {
  thickness: number
  cuts: Cut[]
}
export interface Result {
  sheets: Sheet[]
  stock: Stock
}
export const standard: Stock = {
  width: 300,
  height: 200,
  margin: 5,
  gap: 3,
  kerf: 0,
  inside: false,
  material: 'Mild steel',
  rotation: 'Free',
}
type Outline = {
  key: string
  label: string
  width: number
  height: number
  loops: Loop[]
  rotation: number
  area: number
}
type Position = { x: number; y: number; score: number }
export function measure(sheet: Sheet, stock: Stock) {
  const used = sheet.cuts.reduce((sum, c) => sum + c.area, 0)
  return {
    area: used,
    utilization: used / (stock.width * stock.height),
    length: sheet.cuts.reduce((sum, c) => sum + length(c.loops), 0),
    pierces: sheet.cuts.reduce((sum, c) => sum + c.loops.length, 0),
  }
}
function placement(
  shape: Outline,
  x: number,
  y: number,
  id: string,
  ordinal: number
): Cut {
  return { ...shape, x, y, id, ordinal, loops: translate(shape.loops, x, y) }
}

export const inset = (s: Stock) => s.margin + s.kerf / 2
const clearance = (s: Stock) => s.gap + s.kerf
const precision = 1e-6
export function insideSheet(
  c: Pick<Cut, 'x' | 'y' | 'width' | 'height'>,
  s: Stock
) {
  const bound = inset(s) - precision
  return (
    c.x >= bound &&
    c.y >= bound &&
    c.x + c.width <= s.width - bound &&
    c.y + c.height <= s.height - bound
  )
}
export function overlap(a: Cut, b: Cut, s: Stock) {
  const gap = clearance(s)
  if (
    a.x + a.width + gap <= b.x + precision ||
    b.x + b.width + gap <= a.x + precision ||
    a.y + a.height + gap <= b.y + precision ||
    b.y + b.height + gap <= a.y + precision
  ) {
    return false
  }
  return conflicts(a.loops, b.loops, gap, s.inside)
}
export function validPlacement(part: Cut, sheet: Sheet, s: Stock) {
  return (
    insideSheet(part, s) &&
    !sheet.cuts.some((other) => other.id !== part.id && overlap(part, other, s))
  )
}
export function move(part: Cut, x: number, y: number): Cut {
  return { ...part, x, y, loops: translate(part.loops, x - part.x, y - part.y) }
}
export function rotate(part: Cut, stock: Stock): Cut {
  if (stock.rotation === 'Fixed') {
    return part
  }
  const turns = stock.rotation === 'Free' ? 1 : 2
  let loops = normalize(part.loops)
  for (let k = 0; k < turns; k++) {
    loops = quarterTurn(loops)
  }
  const { right: width, top: height } = box(loops)
  return {
    ...part,
    width,
    height,
    rotation: (part.rotation + 90 * turns) % 360,
    loops: translate(loops, part.x, part.y),
  }
}
export function replaceCut(
  result: Result,
  index: number,
  cut: Cut
): Result | Error {
  const sheet = result.sheets[index]
  if (
    !sheet?.cuts.some((c) => c.id === cut.id) ||
    !validPlacement(cut, sheet, result.stock)
  ) {
    return new Error(
      'Placement needs more clearance. The previous layout is unchanged.'
    )
  }
  return {
    ...result,
    sheets: result.sheets.map((other, i) =>
      i === index
        ? { ...sheet, cuts: sheet.cuts.map((p) => (p.id === cut.id ? cut : p)) }
        : other
    ),
  }
}

function orientations(profile: Profile, stock: Stock) {
  const paths = compensated(profile.loops, stock.kerf)
  if (paths instanceof Error) {
    return paths
  }
  let loops = normalize(paths)
  const rotated: Outline[] = []
  for (let i = 0; i < 4; i++) {
    if (
      i === 0 ||
      stock.rotation === 'Free' ||
      (stock.rotation === 'Grain locked' && i === 2)
    ) {
      const { right: width, top: height } = box(loops)
      if (
        insideSheet({ x: inset(stock), y: inset(stock), width, height }, stock)
      ) {
        rotated.push({
          loops,
          rotation: i * 90,
          width,
          height,
          area: profile.area,
          label: profile.label,
          key: profile.key,
        })
      }
    }
    if (stock.rotation === 'Fixed') {
      break
    }
    loops = quarterTurn(loops)
  }
  return rotated
}

// Try sheet edges, aligned rows, contact at contour vertices and optionally
// the voids inside existing parts. Every candidate receives the polygon test.
function candidates(shape: Outline, cuts: Cut[], s: Stock, maxY: number) {
  const gap = clearance(s),
    border = inset(s)
  const positions = new Map<string, Position>()
  function put(x: number, y: number) {
    if (!insideSheet({ x, y, width: shape.width, height: shape.height }, s)) {
      return
    }
    const key = `${Math.round(x * 1000)},${Math.round(y * 1000)}`
    if (positions.has(key)) {
      return
    }
    const bottom = y + shape.height
    // Compact rows first, then fill to the left within the same row.
    positions.set(key, {
      x,
      y,
      score: Math.max(maxY, bottom) * 1e6 + y * 100 + x + shape.height * 0.01,
    })
  }
  put(border, border)
  const xs = new Set<number>([border]),
    ys = new Set<number>([border])
  for (const cut of cuts) {
    const x = cut.x + cut.width + gap,
      y = cut.y + cut.height + gap
    put(x, cut.y)
    put(cut.x, y)
    put(x, border)
    put(border, y)
    put(cut.x - shape.width - gap, cut.y)
    put(cut.x, cut.y - shape.height - gap)
    xs.add(x)
    ys.add(y)
    if (s.inside) {
      for (const hole of cut.loops.slice(1)) {
        const { left, right, bottom, top } = box([hole])
        if (
          right - left < shape.width + gap * 2 ||
          top - bottom < shape.height + gap * 2
        ) {
          continue
        }
        put(left + gap, bottom + gap)
        put((left + right - shape.width) / 2, (top + bottom - shape.height) / 2)
      }
    }
    if (cuts.length <= 36 && Math.abs(signedFill(cut) - 1) > 0.001) {
      for (const [cx, cy] of featurePoints(cut.loops[0])) {
        put(cx + gap, cut.y)
        put(cut.x, cy + gap)
        put(cx + gap, cy + gap)
        put(cx - gap - shape.width, cy - gap - shape.height)
        put(cx + gap, cy - gap - shape.height)
        put(cx - gap - shape.width, cy + gap)
        put(cx + gap, border)
        put(border, cy + gap)
      }
      if (shape.loops[0].length <= 18 && cut.loops[0].length <= 18) {
        for (const [a, b] of cut.loops[0]) {
          for (const [c, d] of shape.loops[0]) {
            put(a - c + gap, b - d)
            put(a - c, b - d + gap)
            put(a - c - gap, b - d)
            put(a - c, b - d - gap)
          }
        }
      }
      // Stagger round parts by half a pitch.
      const dx = (cut.width + shape.width) / 4 + gap / 2
      const dy = (cut.height + shape.height) / 2 + gap
      put(
        cut.x + cut.width / 2 + dx - shape.width / 2,
        cut.y + cut.height / 2 + dy * Math.sqrt(0.75) - shape.height / 2
      )
    }
  }
  if (xs.size * ys.size <= 2200) {
    for (const x of xs) {
      for (const y of ys) {
        put(x, y)
      }
    }
  }
  return [...positions.values()].sort((a, b) => a.score - b.score)
}
function signedFill(shape: Cut) {
  return Math.abs(area([shape.loops[0]])) / (shape.width * shape.height)
}
function featurePoints(loop: Loop): XY[] {
  if (loop.length <= 18) {
    return loop
  }
  const points: XY[] = []
  for (let i = 0; i < 12; i++) {
    points.push(loop[Math.floor((i * loop.length) / 12)])
  }
  return points
}
function best(
  shapes: Outline[],
  sheet: Sheet,
  s: Stock,
  id: string,
  ordinal: number
) {
  let winner: Cut | undefined
  let bestScore = Infinity
  const maxY = sheet.cuts.reduce(
    (h, c) => Math.max(h, c.y + c.height),
    inset(s)
  )
  for (const shape of shapes) {
    for (const pos of candidates(shape, sheet.cuts, s, maxY)) {
      if (pos.score >= bestScore) {
        break
      }
      const part = placement(shape, pos.x, pos.y, id, ordinal)
      if (!validPlacement(part, sheet, s)) {
        continue
      }
      winner = part
      bestScore = pos.score
      break
    }
  }
  return winner
}

export function nest(orders: Order[], s: Stock): Result | Error {
  const nums = [s.width, s.height, s.kerf, s.margin, s.gap]
  if (
    nums.some((v) => !Number.isFinite(v)) ||
    s.width < 1 ||
    s.height < 1 ||
    s.width > 10000 ||
    s.height > 10000 ||
    s.margin < 0 ||
    s.gap < 0.05 ||
    s.kerf < 0 ||
    s.kerf > 10 ||
    s.width <= 2 * inset(s) ||
    s.height <= 2 * inset(s)
  ) {
    return new Error(
      'Check stock dimensions (1–10,000 mm), margins, gap (at least 0.05 mm) and kerf (0–10 mm).'
    )
  }
  const batch = orders.filter((o) => o.quantity !== 0)
  const count = batch.reduce((n, o) => n + o.quantity, 0)
  if (
    !count ||
    count > 250 ||
    batch.some((o) => !Number.isInteger(o.quantity) || o.quantity < 0)
  ) {
    return new Error('Choose 1 to 250 parts using whole quantities.')
  }
  const jobs = batch.map(({ profile, quantity }) => ({
    profile,
    quantity,
    shapes: orientations(profile, s),
  }))
  for (const { profile, shapes } of jobs) {
    if (shapes instanceof Error) {
      return new Error(`${profile.label} · ${shapes.message}`)
    }
    if (!shapes.length) {
      return new Error(
        `${profile.label} does not fit. Increase stock, change rotation or reduce the margin.`
      )
    }
  }
  jobs.sort(
    (a, b) =>
      b.profile.area - a.profile.area ||
      Math.max(b.profile.width, b.profile.height) -
        Math.max(a.profile.width, a.profile.height)
  )
  const sheets: Sheet[] = []
  for (const { profile, quantity, shapes } of jobs) {
    if (shapes instanceof Error) {
      return shapes
    }
    const ordinal = orders.findIndex((o) => o.profile.key === profile.key)
    for (let k = 1; k <= quantity; k++) {
      const id = `${String(ordinal + 1)}-${k}`
      let inserted = false
      for (const sheet of sheets) {
        if (Math.abs(sheet.thickness - profile.thickness) > 0.001) {
          continue
        }
        const candidate = best(shapes, sheet, s, id, ordinal)
        if (candidate) {
          sheet.cuts.push(candidate)
          inserted = true
          break
        }
      }
      if (!inserted) {
        const sheet: Sheet = { thickness: profile.thickness, cuts: [] }
        const first = best(shapes, sheet, s, id, ordinal)
        if (!first) {
          return new Error(`Could not place ${profile.label}.`)
        }
        sheet.cuts.push(first)
        sheets.push(sheet)
      }
    }
  }
  return { stock: { ...s }, sheets }
}
