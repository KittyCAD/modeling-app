import { BufferGeometry, Color, Float32BufferAttribute } from 'three'
import {
  type Aircraft,
  bodySections,
  canopySections,
  profile,
  ribStations,
  wing,
  tail,
} from '@src/lib/aircraft/design'

type Point3 = [number, number, number]
const skin = new Color('#B8D5EC')
const circle = Array.from({ length: 32 }, (_, i) => {
  const angle = (2 * Math.PI * i) / 32
  return [Math.cos(angle), Math.sin(angle)]
})

// Join corresponding points of the same sections used for KCL. One mesh
// serves every camera while the slider moves, without any solid operations.
export function previewGeometry(d: Aircraft, frame: boolean) {
  const positions: number[] = []
  const colors: number[] = []
  const indices: number[] = []
  function loft(rings: Point3[][], color = skin) {
    const n = rings[0].length
    const start = positions.length / 3
    for (const ring of rings) {
      const row = positions.length / 3
      for (let i = 0; i < n; i++) {
        positions.push(...ring[i])
        colors.push(color.r, color.g, color.b)
        if (row === start) continue
        const a = row + i,
          b = row + ((i + 1) % n)
        indices.push(a - n, b - n, a, b - n, b, a)
      }
    }
    // Both the circle and airfoil run from one end to the other and back.
    // Close the end faces separately to keep the surface normals smooth.
    for (const ring of [rings[0], rings[rings.length - 1]]) {
      const cap = positions.length / 3
      for (const point of ring) {
        positions.push(...point)
        colors.push(color.r, color.g, color.b)
      }
      for (let i = 0; i < n / 2; i++) {
        const a = cap + i,
          b = cap + n - i
        if (i > 0) indices.push(a, b, b - 1)
        if (i + 1 < n / 2) indices.push(a, b - 1, a + 1)
      }
    }
  }

  for (const [stations, color] of [
    [bodySections, '#E3EDF4'],
    [canopySections, '#183754'],
  ] as const) {
    loft(
      stations.map(([x, r, z]) =>
        circle.map(([a, b]) => [
          x * d.length,
          a * r * d.diameter,
          (z + b * r) * d.diameter,
        ])
      ),
      new Color(color)
    )
  }

  const shape = wing(d)
  const half = d.span / 2
  for (const sign of [-1, 1]) {
    const section = (s: number, offset = 0) =>
      shape
        .section(s)
        .map<Point3>(([x, z]) => [x, sign * (s * half + offset), z])
    if (frame) {
      for (const s of ribStations(d)) loft([section(s, -1), section(s, 1)])
      loft(
        [0, 1].map((s) => {
          const [x, z] = shape.center(s)
          return circle.map(([a, b]) => [
            x + (a * d.spar) / 2,
            sign * s * half,
            z + (b * d.spar) / 2,
          ])
        }),
        new Color('#DB7130')
      )
    } else {
      loft([section(0), section(1)])
    }
  }
  if (d.tailSpan) {
    const foil = profile('0009')
    for (const sign of [-1, 1, 0]) {
      const stations = sign ? tail.horizontal : tail.fin
      loft(
        stations.map(({ lead, chord, station }) =>
          foil.map(([x, z]) => [
            d.length * tail.x + (x * chord - lead) * d.tailSpan,
            (sign ? sign * station : -z * chord) * d.tailSpan,
            d.diameter * tail.z + (sign ? z * chord : station) * d.tailSpan,
          ])
        ),
        sign ? skin : new Color('#2261A6')
      )
    }
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return geometry
}
