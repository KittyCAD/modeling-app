import type { ModelingMachineEvent } from '@src/lib/kcl/modeling/interactionSession'
import { geometryTool } from '@src/lib/kcl/tools/geometry'

export const geometryTools = [
  geometryTool('Named View'),
  geometryTool('Extrude'),
  geometryTool('Sweep'),
  geometryTool('Loft'),
  geometryTool('Revolve'),
  geometryTool('Shell'),
  geometryTool('Hole'),
  geometryTool('Boolean Subtract'),
  geometryTool('Boolean Union'),
  geometryTool('Boolean Intersect'),
  geometryTool('Boolean Split'),
  geometryTool('Offset plane'),
  geometryTool('Helix'),
  geometryTool('Helical Gear'),
  geometryTool('Herringbone Gear'),
  geometryTool('Spur Gear'),
  geometryTool('Ring Gear'),
  geometryTool('Fillet'),
  geometryTool('Chamfer'),
  geometryTool('Appearance'),
  geometryTool('Delete'),
  geometryTool('Translate'),
  geometryTool('Rotate'),
  geometryTool('Scale'),
  geometryTool('Clone'),
  geometryTool('Mirror 3D'),
  geometryTool('Pattern Circular 3D'),
  geometryTool('Pattern Linear 3D'),
  geometryTool('GDT Flatness'),
  geometryTool('GDT Straightness'),
  geometryTool('GDT Circularity'),
  geometryTool('GDT Cylindricity'),
  geometryTool('GDT Position'),
  geometryTool('GDT Profile'),
  geometryTool('GDT Distance'),
  geometryTool('GDT Perpendicularity'),
  geometryTool('GDT Angularity'),
  geometryTool('GDT Concentricity'),
  geometryTool('GDT Symmetry'),
  geometryTool('GDT Runout'),
  geometryTool('GDT Parallelism'),
  geometryTool('GDT Annotation'),
  geometryTool('GDT Note'),
  geometryTool('GDT Datum'),
  geometryTool('Flip Surface'),
  geometryTool('Join Surfaces'),
  geometryTool('Delete Face'),
  geometryTool('Blend'),
]

export function isGeometrySubmission(event: {
  type: string
}): event is Extract<
  ModelingMachineEvent,
  { type: (typeof geometryTools)[number]['name'] }
> {
  return geometryTools.some(({ name }) => name === event.type)
}
