// KCL 1.0 sketch segment functions that take a tag. Kept in its own module so
// AST lookup and face tagging share one list without an import cycle.
const SKETCH_TAGGABLE_HELPERS = [
  'arc',
  'arcTo',
  'line',
  'lineTo',
  'circleThreePoint',
  'circle',
  'xLine',
  'yLine',
  'xLineTo',
  'yLineTo',
  'angledLine',
  'angledLineOfXLength',
  'angledLineOfYLength',
  'angledLineThatIntersects',
  'angledLineToX',
  'angledLineToY',
  'tangentialArc',
  'tangentialArcTo',
  'startProfile',
] as const

export function isTaggableSketchSegment(name: string): boolean {
  return SKETCH_TAGGABLE_HELPERS.includes(
    name as (typeof SKETCH_TAGGABLE_HELPERS)[number]
  )
}
