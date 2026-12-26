import { defaultColors } from '@src/lib/workInstructions/operations/motion'
import type { Approach, Plan, Step } from '@src/lib/workInstructions/sequence'
import {
  type Pair,
  radial,
  ring,
  type ShapeSpec,
  valveKcl,
  valveModel,
} from '@src/lib/workInstructions/valve'

// The centers belong to the same square on both faces. Positive X is the head end.
const centers: Pair[] = [
  [27, 27],
  [-27, 27],
  [-27, -27],
  [27, -27],
]
const stations = ['A', 'B', 'C', 'D']
const arc = (
  x: number,
  y: number,
  r: number,
  angle: number,
  amount: number,
  steps: number
) =>
  Array.from({ length: steps + 1 }, (_, i): Pair => {
    const a = ((angle + (amount * i) / steps) * Math.PI) / 180
    return [x + r * Math.cos(a), y + r * Math.sin(a)]
  })
const flange = (front: boolean): ShapeSpec[] => {
  const rim = centers.flatMap(([y, z], i) => {
    const a = i * 90
    const t = ((a + 90) * Math.PI) / 180
    const lobe = arc(y, z, 11, a - 20, 130, 10)
    return [...lobe, [32.4 * Math.cos(t), 32.4 * Math.sin(t)] as Pair]
  })
  return [
    {
      axis: 'X',
      start: front ? -40 : 30,
      length: 10,
      outline: rim,
      holes: [
        [0, 0, 14],
        ...centers.map(([y, z]): [number, number, number] => [y, z, 5.4]),
      ],
    },
    // A small counterbore leaves a real shoulder rather than two
    // coincident cylindrical faces in the union.
    ring(front ? -55 : 39, 16, 22, 15.2),
  ]
}
const sections: Record<string, ShapeSpec[]> = {
  housing: [ring(-30, 60, 32, 25.1)],
  outletSeat: [ring(21, 9, 24.8, 13.5)],
  outletFlange: flange(false),
  inletSeat: [ring(-30, 9, 24.8, 13.5)],
  inletFlange: flange(true),
  stem: [ring(24.9, 37.1, 5, 0, 'Z')],
  packingGland: [ring(32, 5, 14, 5.2, 'Z'), ring(37, 10, 10.5, 5.2, 'Z')],
  handle: [
    {
      axis: 'Z',
      start: 47,
      length: 6,
      outline: [...arc(0, 0, 11, -90, 180, 16), [-22, 10], [-22, -10]],
      holes: [[0, 0, 5.2]],
    },
    {
      axis: 'Y',
      start: -8,
      length: 16,
      outline: [
        [-19, 48],
        [-23, 48],
        [-48, 75],
        [-55, 75],
        [-55, 81],
        [-45, 81],
        [-20, 54],
        [-19, 53],
      ],
      holes: [],
    },
    {
      axis: 'Z',
      start: 74,
      length: 9,
      outline: [
        ...arc(-149, 0, 13.5, 90, 180, 16),
        [-52, -11],
        [-48, -9],
        [-48, 9],
        [-52, 11],
      ],
      holes: [],
    },
  ],
  stemWasher: [ring(53, 2, 11, 5.2, 'Z')],
  lockNut: [{ ...ring(55, 7, 9, 5.2, 'Z'), outline: radial(9.4, 6) }],
}
for (const [i, [y, z]] of centers.entries()) {
  const hex = (r: number) =>
    radial(r, 6, Math.PI / 6).map(([u, v]): Pair => [y + u, z + v])
  const suffix = stations[i]
  sections[`tieBolt${suffix}`] = [
    { axis: 'X', start: -54, length: 95, outline: [y, z, 4.8], holes: [] },
    { axis: 'X', start: 40, length: 7.5, outline: hex(9.2), holes: [] },
  ]
  sections[`tieWasher${suffix}`] = [
    {
      axis: 'X',
      start: -42,
      length: 2,
      outline: [y, z, 9.7],
      holes: [[y, z, 5.1]],
    },
  ]
  sections[`tieNut${suffix}`] = [
    {
      axis: 'X',
      start: -51,
      length: 9,
      outline: hex(9.2),
      holes: [[y, z, 5.05]],
    },
  ]
}
const bolts = stations.map((s) => `tieBolt${s}`)
const washers = stations.map((s) => `tieWasher${s}`)
const nuts = stations.map((s) => `tieNut${s}`)
const order = [
  'housing',
  'outletSeat',
  'outletFlange',
  'ball',
  'inletSeat',
  'inletFlange',
  'stem',
  'packingGland',
  'handle',
  'stemWasher',
  'lockNut',
  ...bolts,
  ...washers,
  ...nuts,
]
export function boltedFixture() {
  return valveModel(sections, order, 'Bolted ball valve.kcl')
}
export function boltedKcl() {
  return valveKcl(sections)
}
const key = (name: string) => `solid:${name}`
export const isBolted = (plan: Plan) =>
  Object.keys(plan.parts).length === order.length &&
  order.every((name) => Object.hasOwn(plan.parts, key(name)))
type Operation = [string, Approach, number, string, string]
const setup: Operation[] = [
  [
    'Orient the housing',
    '+Z',
    0,
    'Set the housing with its stem port facing up.',
    'The flow passage is horizontal.',
  ],
  [
    'Seat the outlet ring',
    '+X',
    47,
    'Align the outlet seat with the housing bore.',
    'The seat is concentric with the bore.',
  ],
  [
    'Fit the outlet flange',
    '+X',
    96,
    'Match the four mounting holes to the body.',
    'The flange sits flush with the housing.',
  ],
  [
    'Insert the ball',
    '-X',
    80,
    'Align the passage in the ball with the flow axis.',
    'The stem opening faces the ball.',
  ],
  [
    'Seat the inlet ring',
    '-X',
    132,
    'Guide the inlet seat into the open end.',
    'The seat is centered on the ball.',
  ],
  [
    'Fit the inlet flange',
    '-X',
    176,
    'Align each inlet hole with the opposite hole.',
    'Both flanges share the same bolt pattern.',
  ],
  [
    'Insert the stem',
    '+Z',
    55,
    'Guide the stem into the radial port.',
    'The stem is centered in the port.',
  ],
  [
    'Fit the gland',
    '+Z',
    79,
    'Lower the gland over the stem.',
    'The wide shoulder is nearest the housing.',
  ],
  [
    'Position the lever',
    '+Z',
    94,
    'Align the lever with the open passage.',
    'The lever clears the flange and its fasteners.',
  ],
  [
    'Add the stem washer',
    '+Z',
    116,
    'Center the washer on the stem.',
    'The washer lies flat on the lever.',
  ],
  [
    'Fit the stem nut',
    '+Z',
    134,
    'Locate the retaining nut above the stem washer.',
    'The lever is between the gland and the washer.',
  ],
]
const sets: Array<{
  parts: string[]
  targets: string[]
  op: Operation
  tool: string
}> = [
  {
    parts: bolts,
    targets: ['inletFlange', 'outletFlange'],
    op: [
      'Insert the bolts',
      '+X',
      122,
      'Align the four through-bolts with both flanges. Slide them in from the outlet side.',
      'All four heads meet the outlet flange.',
    ],
    tool: 'Alignment fixture',
  },
  {
    parts: washers,
    targets: bolts,
    op: [
      'Add the washers',
      '-X',
      84,
      'Place one washer over each bolt on the inlet side.',
      'Each washer rests flat against the inlet flange.',
    ],
    tool: 'Visual check',
  },
  {
    parts: nuts,
    targets: bolts,
    op: [
      'Fit the four nuts',
      '-X',
      108,
      'Align each nut with a through-bolt. Seat all four against the washers.',
      'Check that every washer is captured and the bolt ends project evenly.',
    ],
    tool: 'Socket wrench',
  },
]
export function boltedPlan(plan: Plan): Plan {
  if (!isBolted(plan) || plan.steps.length !== order.length) {
    return plan
  }
  const items = new Map(plan.steps.map((step) => [step.part, step]))
  const steps: Step[] = []
  function place(
    name: string,
    op: Operation,
    tool = '',
    members?: string[],
    targets?: string[]
  ) {
    const prior = items.get(key(name))
    if (!prior) {
      return
    }
    const [title, from, travel, instruction, check] = op
    steps.push({
      ...prior,
      title,
      from,
      travel,
      instruction,
      check,
      tool,
      ...(members && targets
        ? {
            motion: {
              members: members.map(key),
              targets: targets.map(key),
              ...defaultColors,
            },
          }
        : {}),
    })
  }
  for (const [i, op] of setup.entries()) {
    place(order[i], op)
  }
  for (const { parts, targets, op, tool } of sets) {
    for (const [i, name] of parts.entries()) {
      place(
        name,
        i === 0
          ? op
          : [`${op[0]} · ${stations[i]}`, op[1], op[2], op[3], op[4]],
        tool,
        i === 0 ? parts : undefined,
        targets
      )
    }
  }
  return { ...plan, title: 'Bolted ball valve', steps }
}
