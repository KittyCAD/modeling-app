import { constraintTools } from '@src/lib/kcl/sketch/constraints'
import { dimension } from '@src/lib/kcl/sketch/dimension'
import { trim } from '@src/lib/kcl/sketch/trim'
import { spline } from '@src/lib/kcl/sketch/spline'
import { tangentialArc } from '@src/lib/kcl/sketch/tangentialArc'
import { threePointArc } from '@src/lib/kcl/sketch/threePointArc'
import { centerArc } from '@src/lib/kcl/sketch/centerArc'
import { CircleTool } from '@src/lib/kcl/sketch/circleTool'
import { rectangles } from '@src/lib/kcl/sketch/rectangle'
import { line } from '@src/lib/kcl/sketch/line'
import { point } from '@src/lib/kcl/sketch/point'
import type { SketchTool } from '@src/lib/kcl/sketch/workflow'

/** The file route uses the same contributions as a Modeling Area without a registry. */
export const builtInSketchTools: readonly SketchTool[] = [
  line,
  point,
  CircleTool,
  tangentialArc,
  threePointArc,
  centerArc,
  ...rectangles,
  trim,
  ...constraintTools,
  dimension,
  spline,
]

/** Shortcuts and active sessions must agree on which contribution owns an ID. */
export function resolveSketchTool(
  id: SketchTool['id'] | undefined,
  catalog: readonly SketchTool[] = builtInSketchTools
): SketchTool | undefined {
  const matches = catalog.filter((tool) => tool.id === id)
  return matches.length === 1 ? matches[0] : undefined
}
