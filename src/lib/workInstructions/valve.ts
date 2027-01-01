import type { SolidMesh, SolidModel } from '@src/lib/kcl/scene/solidMeshes'
import type { Approach, Plan } from '@src/lib/workInstructions/sequence'
import {
  Box3,
  BufferGeometry,
  ExtrudeGeometry,
  Float32BufferAttribute,
  LatheGeometry,
  Path,
  Shape,
  Vector2,
  Vector3,
} from 'three'

// The Home example and the downloadable, editable KCL use the same dimensions.
// Projects always render the meshes returned by their own Modeling session.
export type Pair = [number, number]
type Circle = [number, number, number]
type Profile = Circle | Pair[]
export type ShapeSpec = {
  axis: 'X' | 'Y' | 'Z'
  start: number
  length: number
  outline: Profile
  holes: Circle[]
}
export const ring = (
  start: number,
  length: number,
  radius: number,
  bore: number,
  axis: 'X' | 'Z' = 'X'
): ShapeSpec => ({
  start,
  length,
  axis,
  outline: [0, 0, radius],
  holes: bore ? [[0, 0, bore]] : [],
})
export const radial = (r: number, n: number, offset = 0) =>
  Array.from(
    { length: n },
    (_, i): Pair => [
      r * Math.cos(offset + (i * Math.PI * 2) / n),
      r * Math.sin(offset + (i * Math.PI * 2) / n),
    ]
  )
const flange = (start: number) => {
  const plate = ring(start, 11, 43, 13)
  for (const [x, y] of radial(34, 8, Math.PI / 8)) {
    plate.holes.push([x, y, 3.6])
  }
  return plate
}
const lever: ShapeSpec = {
  axis: 'Z',
  start: 47,
  length: 5,
  holes: [[0, 0, 5.15]],
  outline: [
    ...radial(11, 40).slice(10, 31),
    [17, -8],
    [38, -7],
    [84, -8],
    [89, -6],
    [91, -3],
    [91, 3],
    [89, 6],
    [84, 8],
    [38, 7],
    [17, 8],
  ],
}
const shapes: Record<string, ShapeSpec[]> = {
  inletFlange: [flange(-65), ring(-54, 14, 21, 13), ring(-40, 8, 30, 13)],
  inletGasket: [ring(-32, 2, 30, 18)],
  inletSeat: [ring(-30, 9, 24.8, 13.5)],
  housing: [ring(-30, 60, 32, 25.1)],
  outletSeat: [ring(21, 9, 24.8, 13.5)],
  outletGasket: [ring(30, 2, 30, 18)],
  outletFlange: [ring(32, 8, 30, 13), ring(40, 14, 21, 13), flange(54)],
  stem: [ring(24.9, 33.1, 5, 0, 'Z')],
  packingGland: [ring(32, 5, 13, 5.15, 'Z'), ring(37, 10, 9, 5.15, 'Z')],
  handle: [lever],
  lockNut: [{ ...ring(52, 6, 9, 5.1, 'Z'), outline: radial(9, 6) }],
}
const ballRadius = 24.8
const passage = 13
const half = Math.sqrt(ballRadius ** 2 - passage ** 2)
const whole = Math.PI * 2
const profile = (spec: ShapeSpec) => {
  const path = new Shape()
  const shape = spec.outline
  if (typeof shape[0] === 'number') {
    const [x, y, r] = shape as Circle
    path.absarc(x, y, r, 0, whole, false)
  } else {
    for (const [i, [x, y]] of (shape as Pair[]).entries()) {
      if (i) {
        path.lineTo(x, y)
      } else {
        path.moveTo(x, y)
      }
    }
    path.closePath()
  }
  for (const [x, y, r] of spec.holes) {
    const hole = new Path()
    hole.absarc(x, y, r, 0, whole, true)
    path.holes.push(hole)
  }
  const g = new ExtrudeGeometry(path, {
    depth: spec.length,
    bevelEnabled: false,
    curveSegments: 48,
  })
  g.translate(0, 0, spec.start)
  if (spec.axis === 'X') {
    g.rotateZ(Math.PI / 2).rotateY(Math.PI / 2)
  } else if (spec.axis === 'Y') {
    g.rotateX(Math.PI / 2)
  }
  return g
}
function rotor() {
  const arc = Math.acos(passage / ballRadius)
  const curve = Array.from({ length: 49 }, (_, i) => {
    const a = -arc + (2 * arc * i) / 48
    return new Vector2(ballRadius * Math.cos(a), ballRadius * Math.sin(a))
  })
  curve.push(curve[0])
  const g = new LatheGeometry(curve, 96).rotateZ(-Math.PI / 2)
  const out = g.toNonIndexed()
  g.dispose()
  return out
}

// Cylinder wall with the radial opening for the stem. Sample both edges
// of the opening at equal Y coordinates so its inner wall is watertight.
function housing() {
  const points: number[] = []
  const quad = (a: Vector3, b: Vector3, c: Vector3, d: Vector3) => {
    for (const p of [a, b, c, a, c, d]) {
      points.push(p.x, p.y, p.z)
    }
  }
  const hole = 5.2,
    limit = 30
  const strip = (r: number, i: number, sign: number) => {
    const y = hole * Math.sin((i / 32 - 0.5) * Math.PI)
    const z = Math.sqrt(r * r - y * y)
    return new Vector3(sign * Math.sqrt(Math.max(0, hole * hole - y * y)), y, z)
  }
  for (const r of [32, 25.1]) {
    const angle = Math.asin(hole / r)
    const point = (x: number, i: number) => {
      const a = angle + ((whole - angle * 2) * i) / 96
      return new Vector3(x, r * Math.sin(a), r * Math.cos(a))
    }
    for (let i = 0; i < 96; i++) {
      quad(
        point(-limit, i),
        point(limit, i),
        point(limit, i + 1),
        point(-limit, i + 1)
      )
    }
    for (const side of [-1, 1]) {
      for (let i = 0; i < 32; i++) {
        const a = strip(r, i, side),
          b = strip(r, i + 1, side)
        quad(a, b, b.clone().setX(limit * side), a.clone().setX(limit * side))
        if (r === 32) {
          quad(a, b, strip(25.1, i + 1, side), strip(25.1, i, side))
        }
      }
    }
  }
  for (const side of [-1, 1]) {
    const rim = (r: number, i: number) => {
      const angle = Math.asin(hole / r)
      const a =
        i <= 96
          ? angle + ((whole - angle * 2) * i) / 96
          : Math.asin((hole / r) * Math.sin(((i - 96) / 32 - 0.5) * Math.PI))
      return new Vector3(side * limit, r * Math.sin(a), r * Math.cos(a))
    }
    for (let i = 0; i < 128; i++) {
      quad(rim(32, i), rim(32, i + 1), rim(25.1, i + 1), rim(25.1, i))
    }
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new Float32BufferAttribute(points, 3))
  return g
}
interface Component {
  label: string
  from: Approach
  travel: number
  text: string
}
const components: Component[] = [
  {
    label: 'housing',
    from: '+Z',
    travel: 0,
    text: 'Orient the barrel with the stem port facing up.',
  },
  {
    label: 'outletSeat',
    from: '+X',
    travel: 56,
    text: 'Align the outlet seat concentrically with the bore.',
  },
  {
    label: 'outletGasket',
    from: '+X',
    travel: 100,
    text: 'Center the gasket against the outlet face.',
  },
  {
    label: 'outletFlange',
    from: '+X',
    travel: 153,
    text: 'Bring the outlet flange squarely against the gasket. Align the bolt pattern.',
  },
  {
    label: 'ball',
    from: '-X',
    travel: 87,
    text: 'Orient the passage with the flow axis and slide the ball into the housing.',
  },
  {
    label: 'inletSeat',
    from: '-X',
    travel: 118,
    text: 'Fit the inlet seat up to the ball.',
  },
  {
    label: 'inletGasket',
    from: '-X',
    travel: 166,
    text: 'Center the gasket on the inlet shoulder.',
  },
  {
    label: 'inletFlange',
    from: '-X',
    travel: 222,
    text: 'Align the inlet bolt pattern with the outlet flange.',
  },
  {
    label: 'stem',
    from: '+Z',
    travel: 25,
    text: 'Locate the stem in the radial port above the ball.',
  },
  {
    label: 'packingGland',
    from: '+Z',
    travel: 68,
    text: 'Position the packing gland around the stem.',
  },
  {
    label: 'handle',
    from: '+Z',
    travel: 84,
    text: 'Orient the handle parallel to the open flow passage.',
  },
  {
    label: 'lockNut',
    from: '+Z',
    travel: 99,
    text: 'Locate the retaining nut at the end of the stem.',
  },
]
export function valveFixture(): SolidModel {
  return valveModel(
    shapes,
    components.map(({ label }) => label),
    'Ball valve.kcl'
  )
}

export function valveModel(
  specs: Record<string, ShapeSpec[]>,
  order: string[],
  file: string
): SolidModel {
  const parts: SolidMesh[] = order.map((label) => {
    const geometries =
      label === 'ball'
        ? [rotor()]
        : label === 'housing'
          ? [housing()]
          : specs[label].map(profile)
    const bounds = new Box3()
    const data: number[] = []
    for (const g of geometries) {
      g.computeBoundingBox()
      if (g.boundingBox) {
        bounds.union(g.boundingBox)
      }
      const array = g.getAttribute('position').array
      for (const n of array) {
        data.push(n)
      }
      g.dispose()
    }
    return {
      key: `solid:${label}`,
      label,
      positions: new Float32Array(data),
      min: bounds.min.toArray(),
      max: bounds.max.toArray(),
    }
  })
  return { file, parts }
}
const acceptance: Record<string, string> = {
  housing: 'The stem opening faces up and the through bore is unobstructed.',
  outletSeat:
    'The seat is concentric with the outlet and fully inside the housing.',
  outletGasket:
    'The gasket sits flat and clears the opening around its full circumference.',
  outletFlange:
    'The outlet flange meets the gasket squarely. The passage is centered.',
  ball: 'The bore is aligned with the outlet passage and the stem port faces the ball.',
  inletSeat:
    'The seat is centered at the inlet and does not project into the flow path.',
  inletGasket:
    'The gasket lies between the inlet face and flange without crossing the bore.',
  inletFlange:
    'The bolt holes line up with the matching bolt pattern on the outlet.',
  stem: 'The stem is aligned with the housing port and the ball centerline.',
  packingGland:
    'The gland surrounds the stem and its shoulder faces the housing.',
  handle: 'The lever is parallel to the flow axis in the open position.',
  lockNut:
    'The handle is between the nut and the gland. Review the quarter turn in Walkthrough.',
}
export function valvePlan(plan: Plan): Plan {
  const steps = components.flatMap(({ label, from, text, travel }) => {
    const item = plan.steps.find((s) => s.part === `solid:${label}`)
    return item
      ? [
          {
            ...item,
            from,
            travel,
            title:
              (label === 'housing' ? 'Set ' : 'Position ') +
              label.replace(/([A-Z])/g, ' $1').toLowerCase(),
            instruction: text,
            check: acceptance[label],
          },
        ]
      : []
  })
  if (
    steps.length !== components.length ||
    steps.length !== plan.steps.length
  ) {
    return plan
  }
  return { ...plan, title: 'Ball valve', steps }
}

const mm = (value: number) => `${Number(value.toFixed(5))}mm`
const pair = (x: number, y: number) => `[var ${mm(x)}, var ${mm(y)}]`
function kclExtrusion(name: string, s: ShapeSpec) {
  const on = s.axis === 'X' ? 'YZ' : s.axis === 'Y' ? 'XZ' : 'XY'
  const plane = s.start ? `offsetPlane(${on}, offset = ${mm(s.start)})` : on
  const circle = ([x, y, r]: Circle) =>
    `circle(center = ${pair(x, y)}, start = ${pair(x + r, y)})`
  const path = s.outline
  const edges =
    typeof path[0] === 'number'
      ? [circle(path as Circle)]
      : (path as Pair[]).map(
          (a, i, points) =>
            `line(start = ${pair(...a)}, end = ${pair(...points[(i + 1) % points.length])})`
        )
  const sk = `${name}Profile`
  return (
    sk +
    ' = sketch(on = ' +
    plane +
    ') {\n' +
    [...edges, ...s.holes.map(circle)]
      .map((e, i) => `  edge${i} = ${e}\n`)
      .join('') +
    '}\n' +
    name +
    'Face = region(segments = [' +
    edges.map((_, i) => `${sk}.edge${i}`).join(', ') +
    '])\n' +
    name +
    ' = extrude(' +
    name +
    'Face, length = ' +
    mm(s.length) +
    ')\nhide(' +
    sk +
    ')\n'
  )
}
export function valveKcl(specs: Record<string, ShapeSpec[]> = shapes) {
  const lines = [
    '// Exploded-view training assembly. Simplified interfaces for illustration only.\n@settings(kclVersion = 3.0, defaultLengthUnit = mm)\n',
  ]
  for (const [label, sections] of Object.entries(specs)) {
    if (label === 'housing') {
      lines.push(
        `${kclExtrusion('barrel', sections[0]) + kclExtrusion('stemOpening', ring(21, 20, 5.2, 0, 'Z'))}housing = subtract(barrel, tools = [stemOpening])\n`
      )
    } else if (sections.length === 1) {
      lines.push(kclExtrusion(label, sections[0]))
    } else if (
      sections.some(
        (s) =>
          s.holes.length === 0 ||
          typeof s.outline[0] !== 'number' ||
          s.axis !== sections[0].axis
      )
    ) {
      const solids = sections.map((s, i) => {
        const id = `${label}Section${i + 1}`
        lines.push(kclExtrusion(id, s))
        return id
      })
      lines.push(`${label} = union([${solids.join(', ')}])\n`)
    } else {
      const bore = sections[0].holes[0][2]
      const outer: Pair[] = sections.flatMap((s) => {
        const radius = (s.outline as Circle)[2]
        return [
          [s.start, radius],
          [s.start + s.length, radius],
        ] as Pair[]
      })
      const first = outer[0][0],
        last = outer[outer.length - 1][0]
      const vertical = sections[0].axis === 'Z'
      const path: Pair[] = [[first, bore], ...outer, [last, bore]]
      const sk = `${label}Section`
      const pt = ([x, r]: Pair) => (vertical ? pair(r, x) : pair(x, r))
      const name = vertical ? label : `${label}Blank`
      const section =
        sk +
        ' = sketch(on = ' +
        (vertical ? 'XZ' : 'XY') +
        ') {\n' +
        path
          .map(
            (v, i) =>
              `  side${i} = line(start = ${pt(v)}, end = ${pt(path[(i + 1) % path.length])})\n`
          )
          .join('') +
        '}\n' +
        label +
        'Region = region(segments = [' +
        path.map((_, i) => `${sk}.side${i}`).join(', ') +
        '])\n' +
        name +
        ' = revolve(' +
        label +
        'Region, axis = ' +
        (vertical ? 'Y' : 'X') +
        ')\nhide(' +
        sk +
        ')\n'
      lines.push(section)
      const flange = sections.find((s) => s.holes.length > 1)
      if (flange) {
        const bit = `${label}Tool`
        lines.push(
          kclExtrusion(bit, {
            axis: 'X',
            outline: flange.holes[1],
            holes: [],
            start: flange.start - 1,
            length: flange.length + 2,
          }) +
            label +
            'Tools = patternCircular3d(' +
            bit +
            ', instances = 8, axis = X, center = [0, 0, 0])\n' +
            label +
            ' = subtract(' +
            name +
            ', tools = ' +
            label +
            'Tools)\n'
        )
      }
    }
  }
  const a = pair(-half, passage),
    b = pair(half, passage)
  lines.push(
    `ballProfile = sketch(on = XY) {\n  rim = arc(start = ${b}, end = ${a}, center = ${pair(0, 0)})\n  bore = line(start = ${a}, end = ${b})\n}\nballFace = region(segments = [ballProfile.rim, ballProfile.bore])\nball = revolve(ballFace, axis = X)\nhide(ballProfile)\n`
  )
  return lines.join('\n')
}
