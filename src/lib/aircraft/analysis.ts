import {
  type Aircraft,
  mix,
  radians,
  sparMargin,
} from '@src/lib/aircraft/design'
import polars from '@src/lib/aircraft/polars.csv?raw'

interface Coefficients {
  cl: number
  cd: number
  confidence: number
}
const catalog = new Map<string, Map<number, Coefficients[]>>()
for (const line of polars.trim().split('\n').slice(1)) {
  const [code, re, angle, cl, cd, confidence] = line.split(',')
  const rows = catalog.get(code) ?? new Map<number, Coefficients[]>()
  const polar = rows.get(+re) ?? []
  polar[Number(angle) + 8] = { cl: +cl, cd: +cd, confidence: +confidence }
  rows.set(+re, polar)
  catalog.set(code, rows)
}
export const profiles = Array.from(catalog.keys())

function blend(a: Coefficients, b: Coefficients, t: number) {
  return {
    cl: mix(a.cl, b.cl, t),
    cd: mix(a.cd, b.cd, t),
    confidence: mix(a.confidence, b.confidence, t),
  }
}

// Interpolate in log(Re), then linearly in angle. Don't extrapolate.
export function polar(code: string, re: number) {
  const rows = catalog.get(code)
  if (!rows) return
  const grid = Array.from(rows.keys())
  const i = grid.findIndex((r) => r >= re)
  if (i < 0 || re < grid[0]) return
  const a = grid[Math.max(0, i - 1)]
  const b = grid[i]
  const low = rows.get(a)
  const high = rows.get(b)
  if (!low || !high) return
  const t = a === b ? 0 : Math.log(re / a) / Math.log(b / a)
  const samples = low.map((row, j) => blend(row, high[j], t))
  return (angle: number) => {
    const x = angle + 8
    if (x < 0 || x > samples.length - 1) return
    return blend(
      samples[Math.floor(x)],
      samples[Math.ceil(x)],
      x - Math.floor(x)
    )
  }
}

export function planform(d: Aircraft) {
  const span = d.span / 1000
  const chord = d.chord / 1000
  const area = (span * chord * (1 + d.taper / 100)) / 2
  const aspect = span ** 2 / area
  const density = 1.225 * (1 - 2.25577e-5 * d.altitude) ** 4.25588
  const pressure = 0.5 * density * d.speed ** 2
  const weight = d.mass * 9.80665
  const required = weight / (pressure * area)
  const rootRe = (density * d.speed * chord) / 1.81e-5
  return {
    span,
    chord,
    area,
    aspect,
    density,
    pressure,
    weight,
    required,
    rootRe,
    tipRe: (rootRe * d.taper) / 100,
  }
}

function strips(d: Aircraft) {
  const { rootRe, tipRe } = planform(d)
  if (rootRe > 2000000 || tipRe < 30000) return
  const stations = []
  for (let i = 0; i < 12; i++) {
    const t = (i + 0.5) / 12
    const re = mix(rootRe, tipRe, t)
    const root = polar(d.root, re)
    const tip = polar(d.tip, re)
    if (!root || !tip) return
    stations.push({ t, root, tip, chord: mix(1, d.taper / 100, t) })
  }
  return stations
}

// Strip estimate with uniform induced angle. The angle searched below is
// the effective root incidence. The geometric angle includes downwash.
export function analyze(d: Aircraft) {
  const { area, aspect, pressure, required, weight } = planform(d)
  const stations = strips(d)
  if (!stations) return { error: 'Reynolds number outside 30k to 2M' }
  const efficiency = 0.82
  const induced = required ** 2 / (Math.PI * aspect * efficiency)
  const sweep = Math.cos(d.sweep * radians)
  function sample(angle: number) {
    let cl = 0
    let cd = 0
    let confidence = 1
    let total = 0
    for (const { t, root, tip, chord } of stations ?? []) {
      const local = angle - d.washout * t
      const a = root(local)
      const b = tip(local)
      if (!a || !b) return
      const s = blend(a, b, t)
      cl += s.cl * chord
      cd += s.cd * chord
      total += chord
      confidence = Math.min(confidence, a.confidence, b.confidence)
    }
    return { cl: (cl * sweep) / total, cd: cd / total, confidence, angle }
  }
  let previous = sample(-8 + d.washout)
  if (!previous) return { error: 'Outside airfoil data' }
  for (let alpha = previous.angle + 0.5; alpha <= 16; alpha += 0.5) {
    const row = sample(alpha)
    if (!row) break
    if (previous.cl <= required && row.cl >= required && row.cl > previous.cl) {
      const ratio = (required - previous.cl) / (row.cl - previous.cl)
      const section = blend(previous, row, ratio)
      if (section.confidence < 0.7) return { error: 'Low airfoil confidence' }
      const angle =
        mix(previous.angle, alpha, ratio) +
        required / (Math.PI * aspect * efficiency * radians)
      const profileDrag = pressure * area * section.cd
      const inducedDrag = pressure * area * induced
      const bodyDrag = (pressure * d.extraDrag) / 10000
      const drag = profileDrag + inducedDrag + bodyDrag
      const watts = (drag * d.speed) / (d.efficiency / 100)
      const minutes = (60 * d.battery) / watts
      return {
        angle,
        profileDrag,
        inducedDrag,
        bodyDrag,
        drag,
        ratio: weight / drag,
        watts,
        minutes,
        range: minutes * d.speed * 0.06,
        confidence: section.confidence,
      }
    }
    previous = row
  }
  return { error: 'No lift match at this speed' }
}

export function speedSweep(d: Aircraft) {
  return Array.from({ length: 37 }, (_, i) => ({
    speed: i + 6,
    result: analyze({ ...d, speed: i + 6 }),
  }))
}

function rate(d: Aircraft, root: string, tip: string) {
  const design = { ...d, root, tip }
  const result = analyze(design)
  const clearance = sparMargin(design)
  const eligible = clearance >= 0 && result.watts !== undefined
  return { design, result, clearance, eligible }
}

type Candidate = ReturnType<typeof rate>

function rank(rows: Candidate[]) {
  return rows.sort(
    (a, b) =>
      Number(b.eligible) - Number(a.eligible) ||
      (a.result.watts ?? Infinity) - (b.result.watts ?? Infinity)
  )
}

export function shortlist(d: Aircraft) {
  return rank(profiles.map((code) => rate(d, code, code)))
}

// Yield between root profiles so changes to the draft cancel an obsolete search.
export async function searchPairs(d: Aircraft, signal: AbortSignal) {
  const rows: Candidate[] = []
  for (const root of profiles) {
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    if (signal.aborted) return
    for (const tip of profiles) rows.push(rate(d, root, tip))
  }
  return rank(rows)
}

export function minimumPower(sweep: ReturnType<typeof speedSweep>) {
  const points = sweep.filter((r) => r.result.watts !== undefined)
  return points.reduce<(typeof points)[number] | undefined>(
    (prev, row) =>
      (prev?.result.watts ?? Infinity) < (row.result.watts ?? Infinity)
        ? prev
        : row,
    undefined
  )
}
