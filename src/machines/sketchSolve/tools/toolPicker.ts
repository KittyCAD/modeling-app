import type {
  ApiConstraint,
  ApiObject,
  ApiSegment,
} from '@rust/kcl-lib/bindings/FrontendApi'
import {
  isConstraint,
  isPointSegment,
} from '@src/machines/sketchSolve/constraints/constraintUtils'
import type { SketchTool } from '@src/lib/kcl/sketch/workflow'
import { builtInSketchTools } from '@src/lib/kcl/registry/sketchTools'
import type { EquipTool } from '@src/machines/sketchSolve/sketchSolveImpl'
export type ToolPickerSelection =
  | { type: 'equip'; tool: EquipTool }
  | { type: 'empty' }
  | { type: 'unsupported' }

export function getToolForConstraintType(
  constraintType: ApiConstraint['type'],
  tools: readonly SketchTool[] = builtInSketchTools
): EquipTool | undefined {
  const matches = tools.filter((tool) => tool.pickConstraint?.(constraintType))
  return matches.length === 1 ? matches[0].id : undefined
}

function getToolForSegment(
  segment: ApiSegment,
  tools: readonly SketchTool[]
): EquipTool | undefined {
  if (segment.type === 'Point' && segment.owner !== null) {
    return undefined
  }

  const matches = tools.filter((tool) => tool.pickSegment === segment.type)
  if (matches.length > 1) return
  return matches[0]?.id
}

export function getToolForApiObject(
  apiObject: ApiObject,
  tools: readonly SketchTool[] = builtInSketchTools
): EquipTool | undefined {
  if (apiObject.kind.type === 'Segment') {
    return getToolForSegment(apiObject.kind.segment, tools)
  }

  if (isConstraint(apiObject)) {
    return getToolForConstraintType(apiObject.kind.constraint.type, tools)
  }

  return undefined
}

export function resolveToolPickerSelection(
  candidates: readonly ApiObject[],
  excludedIds: ReadonlySet<number> = new Set(),
  tools: readonly SketchTool[] = builtInSketchTools
): ToolPickerSelection {
  let hasEligibleCandidate = false

  for (const candidate of candidates) {
    const isOwnedByExcludedSegment =
      isPointSegment(candidate) &&
      candidate.kind.segment.owner !== null &&
      excludedIds.has(candidate.kind.segment.owner)
    if (excludedIds.has(candidate.id) || isOwnedByExcludedSegment) {
      continue
    }

    hasEligibleCandidate = true
    const tool = getToolForApiObject(candidate, tools)
    if (tool) {
      return { type: 'equip', tool }
    }
  }

  return hasEligibleCandidate ? { type: 'unsupported' } : { type: 'empty' }
}
