import type { ModelingCmd } from '@kittycad/lib'
import type { OpenCascadeInstance } from 'replicad-opencascadejs'
import { booleanBodies } from '@src/lib/openCascade/booleanBodies'
import {
  buildBody,
  type Body,
  type Section,
} from '@src/lib/openCascade/geometry'

type LoftCommand = Extract<ModelingCmd, { type: 'loft' | 'twist_extrude' }>

// OCCT lofts one wire at a time. Build the skin and through holes from
// corresponding loops and let the boolean history carry their pick IDs.
export function loftBody(
  oc: OpenCascadeInstance,
  sections: Section[],
  cmd: LoftCommand
): Body | Error {
  const counts = sections.map((s) =>
    'region' in s ? s.region.loops.length : 1
  )
  const count = counts[0]
  if (!counts.every((n) => n === count))
    return new Error('Loft sections need the same number of boundaries')
  if (!count || count === 1) return buildBody(oc, sections, cmd)
  if (cmd.body_type === 'surface')
    return new Error('Surface lofts require a single boundary')
  const parts = new Map<string, Body>()
  try {
    for (let i = 0; i < count; i++) {
      const body = buildBody(oc, sections, cmd, { loopIndex: i })
      if (body instanceof Error) return body
      parts.set(crypto.randomUUID(), body)
    }
    const [target, ...tools] = parts.keys()
    const result = booleanBodies(oc, parts, target, {
      type: 'boolean_subtract',
      target_ids: [target],
      tool_ids: tools,
      tolerance: cmd.tolerance,
    })
    if (result instanceof Error) return result
    const body = parts.get(target)
    if (!body || parts.size !== 1 || !result.any_intersections)
      return new Error('Could not cut the loft boundaries')
    parts.delete(target)
    return body
  } finally {
    for (const body of parts.values()) body.mesh.native.dispose()
  }
}
