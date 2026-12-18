import {
  BoxGeometry,
  CylinderGeometry,
  ExtrudeGeometry,
  Path,
  Shape,
  type BufferGeometry,
} from 'three'

function plate(width: number, depth: number) {
  const shape = new Shape()
  shape.moveTo(-width / 2, -depth / 2)
  shape.lineTo(width / 2, -depth / 2)
  shape.lineTo(width / 2, depth / 2)
  shape.lineTo(-width / 2, depth / 2)
  shape.closePath()
  return shape
}

function disc(radius: number) {
  const shape = new Shape()
  shape.absarc(0, 0, radius, 0, Math.PI * 2)
  return shape
}

function hole(shape: Shape, x: number, y: number, radius: number) {
  const path = new Path()
  path.absarc(x, y, radius, 0, Math.PI * 2, true)
  shape.holes.push(path)
}

function extrude(shape: Shape, depth: number) {
  return new ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: false,
    curveSegments: 32,
  })
}

export interface ChatExample {
  name: string
  color: number
  messages: [question: string, answer: string][]
  geometry: () => BufferGeometry[]
}

// Local examples only. Dimensions in millimeters, with Z up.
export const sampleMount: ChatExample = {
  name: 'Mount',
  color: 0xa2b697,
  messages: [
    [
      'Show the mounting flange.',
      'The central collar rises 22 mm above the flange.',
    ],
    [
      'How are the four mounting holes laid out?',
      'They are equally spaced on a 90 mm bolt circle.',
    ],
  ],
  geometry() {
    const flange = disc(56)
    const collar = disc(30)
    hole(flange, 0, 0, 17)
    hole(collar, 0, 0, 17)
    for (const offset of [-45, 45]) {
      hole(flange, offset, 0, 5)
      hole(flange, 0, offset, 5)
    }
    return [extrude(flange, 9), extrude(collar, 22).translate(0, 0, 9)]
  },
}

export const chatExamples: ChatExample[] = [
  {
    name: 'Bracket',
    color: 0x8cabb9,
    messages: [
      [
        'What does this bracket consist of?',
        'An 8 mm base plate and a 62 mm upright along its rear edge.',
      ],
      [
        'What are the base plate dimensions?',
        'The plate is 158 × 94 mm. The upright footprint is 124 × 12 mm.',
      ],
      [
        'Where are the mounting holes?',
        'There are two Ø16 mm through-holes on the front side, 112 mm apart.',
      ],
      [
        'Can I see how those cuts were made?',
        'Yes. The Feature Tree lists the mounting circles and the through-cut after the two extrusions.',
      ],
    ],
    geometry() {
      const base = plate(158, 94)
      hole(base, -56, -27, 8)
      hole(base, 56, -27, 8)
      return [
        extrude(base, 8),
        new BoxGeometry(124, 12, 62).translate(0, 41, 39),
      ]
    },
  },
  {
    name: 'Hinge',
    color: 0xc3a68e,
    messages: [
      [
        'Show me an open hinge.',
        'The two leaves share a pin along the centerline.',
      ],
      [
        'How does the hinge mount?',
        'Each leaf has two 8 mm through-holes spaced 68 mm apart.',
      ],
    ],
    geometry() {
      const leaf = plate(100, 34)
      hole(leaf, -34, 0, 4)
      hole(leaf, 34, 0, 4)
      const pin = new CylinderGeometry(5, 5, 104, 48).rotateZ(Math.PI / 2)
      return [
        extrude(leaf, 4).translate(0, -21, 0),
        extrude(leaf, 4).translate(0, 21, 0),
        pin.translate(0, 0, 4),
      ]
    },
  },
  sampleMount,
  {
    name: 'Drive Gear',
    color: 0x9eaabe,
    messages: [
      ['How many teeth are there?', 'This gear has 20 teeth and a 24 mm bore.'],
      ['Is the gear face 20 mm wide?', 'Yes, the face width is 20 mm.'],
    ],
    geometry() {
      const gear = new Shape()
      gear.moveTo(44, 0)
      for (let i = 1; i < 80; i++) {
        const angle = (i * Math.PI) / 40
        const radius = i % 4 === 1 || i % 4 === 2 ? 52 : 44
        gear.lineTo(radius * Math.cos(angle), radius * Math.sin(angle))
      }
      gear.closePath()
      hole(gear, 0, 0, 12)
      return [extrude(gear, 20)]
    },
  },
  {
    name: 'Heat Sink',
    color: 0x98b4bd,
    messages: [
      [
        'Add nine cooling fins.',
        'Nine parallel fins rise 32 mm above the base.',
      ],
      [
        'Leave a flat mounting face below.',
        'The underside of the 6 mm base is flat.',
      ],
    ],
    geometry: () => [
      new BoxGeometry(108, 80, 6).translate(0, 0, 3),
      ...Array.from({ length: 9 }, (_, i) =>
        new BoxGeometry(4, 80, 32).translate(12 * (i - 4), 0, 22)
      ),
    ],
  },
  {
    name: 'Roller Pulley',
    color: 0xb7a6bb,
    messages: [
      ['What is the bore diameter?', 'The shaft bore is 20 mm in diameter.'],
      [
        'Keep the center recessed for the belt.',
        'The center track sits 8 mm below the two outer rims.',
      ],
    ],
    geometry() {
      const track = disc(36)
      const rim = disc(44)
      hole(track, 0, 0, 10)
      hole(rim, 0, 0, 10)
      return [
        extrude(rim, 6),
        extrude(track, 28).translate(0, 0, 6),
        extrude(rim, 6).translate(0, 0, 34),
      ]
    },
  },
]
