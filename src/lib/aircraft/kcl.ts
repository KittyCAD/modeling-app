import {
  type Aircraft,
  bodySections,
  canopySections,
  profile,
  ribStations,
  sectionPoint,
  tail,
} from '@src/lib/aircraft/design'

function rounded(n: number) {
  return Number(n.toFixed(7))
}
function data(code: string) {
  return profile(code)
    .map(([x, z]) => `  [${rounded(x)}, ${rounded(z)}]`)
    .join(',\n')
}
function body(name: string, rings: typeof bodySections, color: string) {
  const sections = rings.map(
    ([x, r, z]) =>
      `  ring(${x} * bodyLength, r = ${r} * bodyDiameter, height = ${z} * bodyDiameter)`
  )
  return `${name} = loft([
${sections.join(',\n')}
], vDegree = 1)
  |> appearance(color = "${color}")`
}

function structure(d: Aircraft, circleResult: string) {
  const x = d.sparPosition / 100
  return `// Nominal rib blanks and spar envelopes. No allowance for skin or joints.
sparRadius = ${d.spar / 2}mm
ribThickness = 2mm
sparRoot = [${x} * rootChord, ${rounded(sectionPoint(d.root, x, 0)[1])} * rootChord]
sparTip = tipPoint([${x}, ${rounded(sectionPoint(d.tip, x, 0)[1])}])

fn sparSection(@station, centerPoint) {
  sk = sketch(on = offsetPlane(XZ, offset = station)) {
    c = circle(center = centerPoint, start = [centerPoint[0] + sparRadius, centerPoint[1]])
  }
  ${circleResult}
}
starboardSpar = loft([sparSection(0mm, centerPoint = sparRoot), sparSection(halfSpan, centerPoint = sparTip)])
  |> appearance(color = "#DB7130")
portSpar = mirror3d(starboardSpar, across = XZ)

fn rib(@fraction) {
  outline = map([0..${profile(d.root).length - 1}], f = fn(@i) {
    a = rootPoints[i]
    b = tipPoints[i]
    return [a[0] + fraction * (b[0] - a[0]), a[1] + fraction * (b[1] - a[1])]
  })
  return extrude(section(outline, station = halfSpan * fraction), length = ribThickness, symmetric = true)
}
${ribStations(d)
  .map(
    (t, i) => `starboardRib${i + 1} = rib(${rounded(t)})
portRib${i + 1} = mirror3d(starboardRib${i + 1}, across = XZ)`
  )
  .join('\n')}`
}

const envelope = `starboardWing = loft([section(rootPoints, station = 0mm), section(tipPoints, station = halfSpan)])
  |> appearance(color = "#B8D5EC")
portWing = mirror3d(starboardWing, across = XZ)`

function empennage() {
  const sections = (stations: typeof tail.fin, vertical = false) =>
    stations
      .map(({ station, chord, lead }) => {
        const offset =
          station === 0
            ? '0mm'
            : vertical
              ? `-${station} * tailSpan`
              : `tailSpan / ${1 / station}`
        return `  tailSection(${offset}, chord = ${chord} * tailSpan, lead = tailX - ${lead} * tailSpan)`
      })
      .join(',\n')
  return `// Symmetric NACA 0009 tail surfaces
tailFoil = [
${data('0009')}
]
fn tailSection(@station, chord, lead) {
  outline = map(tailFoil, f = fn(@p) {
    return [lead + p[0] * chord, p[1] * chord]
  })
  return section(outline, station = station)
}
tailX = bodyLength * ${tail.x}
tailZ = bodyDiameter * ${tail.z}
starboardTail = loft([
${sections(tail.horizontal)}
])
  |> translate(z = tailZ, global = true)
  |> appearance(color = "#B8D5EC")
portTail = mirror3d(starboardTail, across = XZ)
fin = loft([
${sections(tail.fin, true)}
])
  |> rotate(roll = 90deg, global = true)
  |> translate(z = tailZ, global = true)
  |> appearance(color = "#2261A6")`
}

export const signature = '// Aircraft Designer v2 '
export const originalSignature = '// Aircraft Designer v1 '

export function aircraftKcl(
  d: Aircraft,
  frame = false,
  format: 'v1-header' | 'v1' | 'v2' = 'v2'
) {
  const legacy = format === 'v1-header'
  const hideSketches = format === 'v2'
  const circleResult = hideSketches
    ? `disk = region(segments = [sk.c])
  hide([sk, disk])
  return disk`
    : 'return region(segments = [sk.c])'
  const edges = profile(d.root).map(
    (_, i, arr) =>
      `    e${i} = line(start = pts[${i}], end = pts[${(i + 1) % arr.length}])`
  )
  const metadata =
    (hideSketches ? signature : originalSignature) +
    JSON.stringify({ design: d, frame })
  const code = `@settings(defaultLengthUnit = mm, kclVersion = 3.0)

// ${d.template}${legacy ? '' : ` | NACA ${d.root} / ${d.tip} | ${frame ? 'Structure' : 'Skin'}`}. Lengths in mm. Positive washout lowers tip incidence.
wingSpan = ${d.span}mm
rootChord = ${d.chord}mm
taper = ${d.taper / 100}
leadingEdgeSweep = ${d.sweep}deg
dihedral = ${d.dihedral}deg
washout = ${d.washout}deg
bodyLength = ${d.length}mm
bodyDiameter = ${d.diameter}mm
${d.tailSpan ? `tailSpan = ${d.tailSpan}mm` : ''}

halfSpan = wingSpan / 2
tipChord = rootChord * taper
tipX = halfSpan * tan(leadingEdgeSweep)
tipZ = halfSpan * tan(dihedral)

// NACA ${d.root} at the root and ${d.tip} at the tip, normalized by chord.
rootFoil = [
${data(d.root)}
]
tipFoil = [
${data(d.tip)}
]

fn section(@pts, station) {
  ${hideSketches ? 'sk =' : 'return'} sketch(on = offsetPlane(XZ, offset = station)) {
${edges.join('\n')}
  }${hideSketches ? '\n  hide(sk)\n  return sk' : ''}
}

fn tipPoint(@p) {
  x = p[0] - 0.25
  return [
    tipX + tipChord * (0.25 + x * cos(washout) - p[1] * sin(washout)),
    tipZ + tipChord * (x * sin(washout) + p[1] * cos(washout))
  ]
}

rootPoints = map(rootFoil, f = fn(@p) {
  return [p[0] * rootChord, p[1] * rootChord]
})
tipPoints = map(tipFoil, f = tipPoint)

${frame ? structure(d, circleResult) : envelope}

fn ring(@station, r, height) {
  sk = sketch(on = offsetPlane(YZ, offset = station)) {
    c = circle(center = [0mm, height], start = [r, height])
  }
  ${circleResult}
}

${body('fuselage', bodySections, '#E3EDF4')}

${body('canopy', canopySections, '#183754')}

${d.tailSpan ? empennage() : ''}
`
  if (legacy) return metadata + '\n' + code
  return code + metadata + '\n'
}
