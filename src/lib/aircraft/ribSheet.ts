import { type Aircraft, ribStations, wing } from '@src/lib/aircraft/design'

// Full-size XZ section templates. Keep reference geometry and labels off
// the outline layer. Mirrored halves share the same in-plane coordinates.
export function ribSheet(d: Aircraft) {
  const shape = wing(d)
  const codes: (number | string)[] = [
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
  ]
  const num = (value: number) => Number(value.toFixed(5))
  let bottom = 0
  for (const [index, t] of ribStations(d).entries()) {
    const points = shape.section(t)
    const left = Math.min(...points.map((p) => p[0]))
    const low = Math.min(...points.map((p) => p[1]))
    const high = Math.max(...points.map((p) => p[1]))
    const [x, z] = shape.center(t)
    for (const side of [0, 1]) {
      const dx = side * (d.chord + 30) - left
      const dz = bottom - low
      codes.push(
        0,
        'LWPOLYLINE',
        100,
        'AcDbEntity',
        8,
        'RIB_OUTLINE',
        100,
        'AcDbPolyline',
        90,
        points.length,
        70,
        1
      )
      for (const [u, v] of points) codes.push(10, num(u + dx), 20, num(v + dz))
      codes.push(
        0,
        'CIRCLE',
        100,
        'AcDbEntity',
        8,
        'SPAR_REFERENCE',
        100,
        'AcDbCircle',
        10,
        num(x + dx),
        20,
        num(z + dz),
        40,
        d.spar / 2
      )
      codes.push(
        0,
        'TEXT',
        100,
        'AcDbEntity',
        8,
        'LABEL',
        100,
        'AcDbText',
        10,
        num(dx + left),
        20,
        num(bottom - 7),
        40,
        3,
        1,
        `${side ? 'R' : 'L'}${index + 1}   ${num((t * d.span) / 2)} mm`,
        100,
        'AcDbText'
      )
    }
    bottom += high - low + 18
  }
  codes.push(0, 'ENDSEC', 0, 'EOF')
  return codes.join('\n') + '\n'
}
