// 63.5 is definitely a bit of a magic number, play with it until it looked right
// if it were 64, that would feel like it's something in the engine where a random

// power of 2 is used, but it's the 0.5 seems to make things look much more correct
export const ZOOM_MAGIC_NUMBER = 63.5

export const INTERSECTION_PLANE_LAYER = 1
export const SKETCH_LAYER = 2

// redundant types so that it can be changed temporarily but CI will catch if left as the wrong type
// eslint-disable-next-line @typescript-eslint/prefer-as-const
export const DEBUG_SHOW_INTERSECTION_PLANE: false = false
// eslint-disable-next-line @typescript-eslint/prefer-as-const
export const DEBUG_SHOW_BOTH_SCENES: false = false

export const RAYCASTABLE_PLANE = 'raycastable-plane'
export const SKETCH_SOLVE_GROUP = 'sketchSolveGroup'

export const X_AXIS = 'xAxis'
export const Y_AXIS = 'yAxis'
export const AXIS_GROUP = 'axisGroup'
export const SKETCH_POINT_HANDLE = 'sketch-point-handle'
export const DEFAULT_SKETCH_SOLVE_DIMMING = 0.8
