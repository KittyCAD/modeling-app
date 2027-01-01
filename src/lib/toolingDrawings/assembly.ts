import {
  Group,
  LatheGeometry,
  Mesh,
  MeshStandardMaterial,
  Vector2,
} from 'three'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'
import { loadModel } from '@src/lib/kcl/drawings/mesh/model'
import type { Pair, Label } from '@src/lib/toolingDrawings/document'

// The fixture is a set of turned profiles, not a general KCL solid tessellator.
export async function buildAssembly(profiles: Pair['profiles']) {
  const group = new Group()
  const material = new MeshStandardMaterial()
  const geometries = profiles.map((profile) => {
    const points = profile.map(([r, z]) => new Vector2(r / 1000, z / 1000))
    if (points[0].y > points[7].y) points.reverse()
    points.push(points[0])
    const geometry = new LatheGeometry(points, 80).rotateX(Math.PI / 2)
    group.add(new Mesh(geometry, material))
    return geometry
  })
  try {
    const bytes = await new GLTFExporter().parseAsync(group, {
      binary: true,
      onlyVisible: true,
    })
    if (!(bytes instanceof ArrayBuffer))
      return new Error('Expected a binary glTF.')
    const file = new File([bytes], 'assembly.glb')
    const model = await loadModel(file, [file])
    if (model instanceof Error) return model
    const axial = profiles.flatMap((profile) => profile.map((p) => p[1]))
    return {
      file,
      model,
      originZ: (Math.max(...axial) + Math.min(...axial)) / 2,
    }
  } finally {
    for (const g of geometries) g.dispose()
    material.dispose()
  }
}
export type Assembly = Exclude<Awaited<ReturnType<typeof buildAssembly>>, Error>
export function cutPercent(pair: Pair) {
  return pair.direction === 'Left' ? 100 - pair.depth : pair.depth
}

// Project the leader on the retained side of the turned face, using its intersection
// with the cut when available. Fully removed features must not leave floating labels.
export function projectedLabel(
  pair: Pair,
  label: Label,
  diameter: number,
  originZ: number
) {
  const sign = pair.direction === 'Left' ? 1 : -1
  const x = diameter * (cutPercent(pair) / 100 - 0.5)
  if (x <= -label.radius) return
  const radius = Math.sqrt(label.radius ** 2 - Math.min(0, x) ** 2)
  const side = label.dy < 0 ? -1 : 1
  return {
    x: sign * (label.z - originZ) * pair.scale,
    y: -side * radius * pair.scale,
    cx: sign * (label.z - originZ + label.dz) * pair.scale,
    cy: -(side * label.radius + label.dy) * pair.scale,
  }
}
