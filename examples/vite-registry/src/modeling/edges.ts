import { Group, Raycaster } from 'three'
import { Line2 } from 'three/addons/lines/Line2.js'
import { LineGeometry } from 'three/addons/lines/LineGeometry.js'
import { LineMaterial } from 'three/addons/lines/LineMaterial.js'
import type { BoundaryRepresentation } from './geometry.ts'
import { sampleEdge } from './sample-edge.ts'

export function createCadEdges(boundary: BoundaryRepresentation | undefined) {
  const group = new Group()
  const normal = new LineMaterial({ color: 0x48556a, linewidth: 1.5 })
  const highlighted = new LineMaterial({ color: 0x4f82ff, linewidth: 3 })
  const labels = new Map<Line2, string>()
  let selected: Line2 | undefined

  boundary?.edges?.forEach((edge, index) => {
    const curve = boundary.curves3D?.[edge.curve[0]]
    if (!curve) return
    const points = sampleEdge(edge, curve, boundary.vertices ?? [])
    if (points instanceof Error || points.length < 2) return
    const geometry = new LineGeometry().setPositions(points.flatMap(({ x, y, z }) => [x, y, z]))
    const line = new Line2(geometry, normal)
    labels.set(line, edge.extras?.KITTYCAD?.uuid ?? String(index + 1))
    group.add(line)
  })

  return {
    group,
    get available() { return labels.size > 0 },
    resize(width: number, height: number) {
      normal.resolution.set(width, height)
      highlighted.resolution.set(width, height)
    },
    clear() {
      if (selected) selected.material = normal
      selected = undefined
    },
    pick(ray: Raycaster, surfaceDistance: number, tolerance: number) {
      ray.params.Line2 = { threshold: 8 }
      const hit = ray.intersectObject(group, true).find(({ distance }) => distance <= surfaceDistance + tolerance)
      if (!(hit?.object instanceof Line2)) return
      selected = hit.object
      selected.material = highlighted
      return labels.get(selected)
    },
    dispose() {
      group.removeFromParent()
      for (const line of labels.keys()) line.geometry.dispose()
      normal.dispose()
      highlighted.dispose()
    },
  }
}
