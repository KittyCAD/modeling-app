import type { Contour } from '@src/lib/openCascade/sketchTransforms'

// Zoo's V0 region mapping used the input curve index to look up a curve
// after merging endpoints. The merged graph visits vertices in order of
// first occurrence, then incident curves in input order. For a rectangle
// that visits sides 1, 4, 2, 3. V1 uses source IDs directly.
export function legacyRegionTags(contours: Contour[]) {
  const segments: string[] = []
  const endpoints: { x: number; y: number; segment: string }[] = []
  for (const { points, segments: ids, circle } of contours) {
    for (const [i, segment] of ids.entries()) {
      segments.push(segment)
      endpoints.push({ ...points[i], segment })
      if (!circle) endpoints.push({ ...points[i + 1], segment })
    }
  }

  // Match toolpaths' COINCIDENT distance in millimeters. This only
  // determines the order of tags. OCCT still builds the original edges.
  const tolerance = 0.0001
  const parent = endpoints.map((_, i) => i)
  function root(i: number) {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]]
      i = parent[i]
    }
    return i
  }
  const order = [...parent].sort((a, b) => endpoints[a].x - endpoints[b].x)
  for (const [i, a] of order.entries()) {
    const p = endpoints[a]
    for (let j = i + 1; j < order.length; j++) {
      const b = order[j]
      const q = endpoints[b]
      if (q.x - p.x > tolerance) break
      if (Math.hypot(q.x - p.x, q.y - p.y) > tolerance) continue
      const left = root(a),
        right = root(b)
      parent[Math.max(left, right)] = Math.min(left, right)
    }
  }
  const vertices = new Map<number, string[]>()
  endpoints.forEach(({ segment }, i) => {
    const key = root(i)
    const incident = vertices.get(key)
    if (incident) incident.push(segment)
    else vertices.set(key, [segment])
  })
  const ordered = new Set([...vertices.values()].flat())
  return new Map([...ordered].map((id, i) => [id, segments[i]]))
}
