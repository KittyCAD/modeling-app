// @ts-check
// Shared by the Playground and the standalone HTML download. Keep it import-free.
export const materials = [
  { name: 'Aluminum', density: 2700, color: 0x9ecdec },
  { name: 'Steel', density: 7850, color: 0xabb9cb },
  { name: 'Brass', density: 8500, color: 0xe7b568 },
]

export const initial = {
  diameter: 112,
  bore: 34,
  thickness: 9,
  holes: 6,
  material: materials[0],
}

// At the smallest diameter the bolt circle leaves room for the largest bore.
/** @type {{key: 'diameter' | 'bore' | 'thickness' | 'holes', label: string, min: number, max: number}[]} */
export const controls = [
  { key: 'diameter', label: 'Outer diameter', min: 90, max: 160 },
  { key: 'bore', label: 'Bore', min: 16, max: 54 },
  { key: 'thickness', label: 'Thickness', min: 4, max: 20 },
  { key: 'holes', label: 'Bolt holes', min: 3, max: 12 },
]

/** @param {typeof initial} part */
export function measure(part) {
  const { diameter, bore, holes, thickness, material } = part
  const pitch = diameter - 20
  const drill = 10
  const bolts = Array.from({ length: holes }, (_, index) => {
    const angle = (2 * Math.PI * index) / holes
    return {
      x: (Math.cos(angle) * pitch) / 2,
      y: (Math.sin(angle) * pitch) / 2,
      radius: drill / 2,
    }
  })
  const cuts = [{ x: 0, y: 0, radius: bore / 2 }, ...bolts]
  const volume =
    (Math.PI / 4) * (diameter ** 2 - bore ** 2 - holes * drill ** 2) * thickness
  return { pitch, drill, cuts, grams: (volume * material.density) / 1e6 }
}

/** @param {typeof initial} part */
export function drawing(part) {
  const circles = [
    { x: 0, y: 0, radius: part.diameter / 2 },
    ...measure(part).cuts,
  ]
  return [
    0,
    'SECTION',
    2,
    'HEADER',
    9,
    '$ACADVER',
    1,
    'AC1015',
    9,
    '$INSUNITS',
    70,
    4,
    0,
    'ENDSEC',
    0,
    'SECTION',
    2,
    'ENTITIES',
    ...circles.flatMap(({ x, y, radius }) => [
      0,
      'CIRCLE',
      100,
      'AcDbEntity',
      8,
      '0',
      100,
      'AcDbCircle',
      10,
      x.toFixed(8),
      20,
      y.toFixed(8),
      30,
      0,
      40,
      radius,
    ]),
    0,
    'ENDSEC',
    0,
    'EOF',
    '',
  ].join('\r\n')
}
