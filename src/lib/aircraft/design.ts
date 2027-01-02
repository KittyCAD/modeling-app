export interface Aircraft {
  template: string
  root: string
  tip: string
  span: number
  chord: number
  taper: number
  sweep: number
  dihedral: number
  washout: number
  length: number
  diameter: number
  tailSpan: number
  spar: number
  sparPosition: number
  ribs: number
  speed: number
  altitude: number
  mass: number
  battery: number
  efficiency: number
  extraDrag: number
}

const survey: Aircraft = {
  template: 'Survey UAV',
  root: '2415',
  tip: '2412',
  span: 2200,
  chord: 280,
  taper: 58,
  sweep: 6,
  dihedral: 4,
  washout: 2,
  length: 1320,
  diameter: 136,
  tailSpan: 620,
  spar: 12,
  sparPosition: 30,
  ribs: 7,
  speed: 18,
  altitude: 0,
  mass: 3.8,
  battery: 120,
  efficiency: 68,
  extraDrag: 48,
}

export const templates: Aircraft[] = [
  survey,
  {
    ...survey,
    template: 'Sailplane',
    root: '3412',
    tip: '2409',
    span: 3200,
    chord: 235,
    taper: 44,
    sweep: 3,
    dihedral: 6,
    length: 1480,
    diameter: 86,
    tailSpan: 570,
    mass: 2.4,
    speed: 14,
    spar: 7,
    battery: 60,
    extraDrag: 22,
  },
  {
    ...survey,
    template: 'Flying wing',
    root: '0012',
    tip: '0009',
    span: 1650,
    chord: 420,
    taper: 40,
    sweep: 28,
    dihedral: 1,
    washout: 3,
    length: 620,
    diameter: 144,
    tailSpan: 0,
    mass: 2.8,
    speed: 20,
    spar: 9,
    battery: 80,
    extraDrag: 32,
  },
  {
    ...survey,
    template: 'Sport plane',
    root: '0015',
    tip: '0012',
    span: 1450,
    chord: 315,
    taper: 72,
    sweep: 4,
    dihedral: 2,
    washout: 0,
    length: 1260,
    diameter: 186,
    tailSpan: 570,
    mass: 3.2,
    speed: 28,
    battery: 105,
    extraDrag: 75,
  },
]

export const radians = Math.PI / 180
export const mix = (a: number, b: number, t: number) => a + (b - a) * t
export type Point = [number, number]

// Four-digit NACA mean line, with thickness applied normal to the line.
// Close the trailing edge so the upper and lower surfaces meet in a loft.
export function sectionPoint(code: string, x: number, side: number): Point {
  const m = Number(code[0]) / 100
  const p = Number(code[1]) / 10 || 0.5
  const t = Number(code.slice(2)) / 100
  const h =
    side *
    5 *
    t *
    (0.2969 * Math.sqrt(x) -
      0.126 * x -
      0.3516 * x ** 2 +
      0.2843 * x ** 3 -
      0.1036 * x ** 4)
  const k = m / (x < p ? p : 1 - p) ** 2
  const theta = Math.atan(2 * k * (p - x))
  return [x - h * Math.sin(theta), m - k * (x - p) ** 2 + h * Math.cos(theta)]
}

// Trailing edge to nose and back. Corresponding indices define the ruling
// of the loft and every intermediate rib.
export function profile(code: string, count = 32): Point[] {
  return Array.from({ length: 2 * count }, (_, i) =>
    sectionPoint(
      code,
      (1 + Math.cos((Math.PI * i) / count)) / 2,
      i < count ? 1 : -1
    )
  )
}

export function tipOffset(d: Aircraft) {
  return {
    x: (d.span / 2) * Math.tan(d.sweep * radians),
    z: (d.span / 2) * Math.tan(d.dihedral * radians),
    chord: (d.chord * d.taper) / 100,
  }
}

export function wing(d: Aircraft) {
  const root = profile(d.root)
  const tip = profile(d.tip)
  const offset = tipOffset(d)
  const angle = d.washout * radians
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  function station(a: Point, b: Point, fraction: number): Point {
    const [x, z] = b
    return [
      mix(
        a[0] * d.chord,
        offset.x + offset.chord * (0.25 + (x - 0.25) * cos - z * sin),
        fraction
      ),
      mix(
        a[1] * d.chord,
        offset.z + offset.chord * ((x - 0.25) * sin + z * cos),
        fraction
      ),
    ]
  }
  const section = (fraction: number) =>
    root.map((p, i) => station(p, tip[i], fraction))
  const center = (fraction: number) =>
    station(
      sectionPoint(d.root, d.sparPosition / 100, 0),
      sectionPoint(d.tip, d.sparPosition / 100, 0),
      fraction
    )
  return { section, center }
}

export function ribStations(d: Aircraft) {
  return Array.from({ length: d.ribs }, (_, i) => (i + 0.5) / d.ribs)
}

// Signed distance to the nearest point of the actual section polygon.
// Check the circular envelope rather than just the vertical section height.
export function sparMargin(d: Aircraft) {
  const shape = wing(d)
  let min = Infinity
  for (const t of [0, ...ribStations(d), 1]) {
    const points = shape.section(t)
    const [x, z] = shape.center(t)
    for (let i = 0; i < points.length; i++) {
      const [x0, z0] = points[i]
      const [x1, z1] = points[(i + 1) % points.length]
      const u = x1 - x0
      const v = z1 - z0
      const s = Math.min(
        1,
        Math.max(0, ((x - x0) * u + (z - z0) * v) / (u * u + v * v))
      )
      min = Math.min(min, Math.hypot(x - x0 - u * s, z - z0 - v * s))
    }
  }
  return min - d.spar / 2
}

// Position along the fuselage from the wing root, radius and vertical
// center, expressed as fractions of length and diameter respectively.
export const bodySections: [number, number, number][] = [
  [-0.32, 0.07, -0.05],
  [-0.302, 0.24, -0.05],
  [-0.245, 0.415, -0.04],
  [-0.14, 0.5, -0.02],
  [0.02, 0.5, -0.02],
  [0.18, 0.38, 0],
  [0.37, 0.2, 0.04],
  [0.58, 0.1, 0.07],
  [0.665, 0.065, 0.07],
  [0.68, 0.025, 0.07],
]
export const canopySections: [number, number, number][] = [
  [-0.244, 0.02, 0.26],
  [-0.18, 0.22, 0.31],
  [-0.102, 0.306, 0.305],
  [-0.046, 0.29, 0.305],
  [0.046, 0.14, 0.36],
  [0.08, 0.025, 0.36],
]

// Tail stations, chord and leading-edge offsets are fractions of tail span.
export const tail = {
  x: 0.63,
  z: 0.07,
  horizontal: [
    { station: 0, chord: 0.23, lead: 0.18 },
    { station: 0.5, chord: 0.12, lead: 0.08 },
  ],
  fin: [
    { station: 0, chord: 0.29, lead: 0.22 },
    { station: 0.31, chord: 0.11, lead: 0.025 },
  ],
}
