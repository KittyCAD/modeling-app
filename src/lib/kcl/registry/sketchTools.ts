import { CircleTool } from '@src/lib/kcl/sketch/circleTool'
import type { SketchTool } from '@src/lib/kcl/sketch/workflow'

/** The file route uses the same contributions as a Modeling Area without a registry. */
export const builtInSketchTools: readonly SketchTool[] = [CircleTool]

/** Shortcuts and active sessions must agree on which contribution owns an ID. */
export function resolveSketchTool(
  id: SketchTool['id'] | undefined,
  catalog: readonly SketchTool[] = builtInSketchTools
): SketchTool | undefined {
  const matches = catalog.filter((tool) => tool.id === id)
  return matches.length === 1 ? matches[0] : undefined
}
