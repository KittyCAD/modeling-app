// Constants shared by the client-side scene and sketch solve code
// This file helps break circular dependencies
import type { Group } from 'three'

// Segment types
export const ARC_SEGMENT = 'arc-segment'
export const ARC_SEGMENT_BODY = 'arc-segment-body'
export const STRAIGHT_SEGMENT = 'straight-segment'
export const STRAIGHT_SEGMENT_BODY = 'straight-segment-body'
export const CIRCLE_SEGMENT = 'circle-segment'
export const TANGENTIAL_ARC_TO_SEGMENT = 'tangential-arc-to-segment'
export const THREE_POINT_ARC_SEGMENT = 'three-point-arc-segment'
export const CIRCLE_THREE_POINT_SEGMENT = 'circle-three-point-segment'

// Constraint types
export const DISTANCE_CONSTRAINT_BODY = 'distance-constraint-body'
export const DISTANCE_CONSTRAINT_ARROW = 'distance-constraint-arrow'
export const DISTANCE_CONSTRAINT_LEADER_LINE =
  'distance-constraint-leading-line'
export const DISTANCE_CONSTRAINT_LABEL = 'distance-constraint-label'

// Handle names
export const EXTRA_SEGMENT_HANDLE = 'extraSegmentHandle'
export const PROFILE_START = 'profile-start'

// Measurements
export const CANVAS_DRAG_THRESHOLD_PX = 10
export const SEGMENT_WIDTH_PX = 1.6

// Segment groups
export const SEGMENT_BODIES = [
  STRAIGHT_SEGMENT,
  TANGENTIAL_ARC_TO_SEGMENT,
  CIRCLE_SEGMENT,
  CIRCLE_THREE_POINT_SEGMENT,
  ARC_SEGMENT,
  THREE_POINT_ARC_SEGMENT,
]

export const SEGMENT_BODIES_PLUS_PROFILE_START = [
  ...SEGMENT_BODIES,
  PROFILE_START,
]

// Colors
export const SEGMENT_BLUE = 0x0000ff

// Helper functions
export function getParentGroup(
  object: any,
  stopAt: string[] = SEGMENT_BODIES
): Group | null {
  if (stopAt.includes(object?.userData?.type)) {
    return object
  } else if (object?.parent) {
    return getParentGroup(object.parent, stopAt)
  }
  return null
}
