import type { Point3d } from '@kittycad/lib'
import type { OpenCascadeInstance } from 'replicad-opencascadejs'

export type Profile =
  | { type: 'circle'; x: number; y: number; radius: number }
  | { type: 'polygon'; points: Point3d[] }

/** Build in sketch coordinates. A rigid transform to the sketch plane preserves volume. */
export function prismVolume(
  oc: OpenCascadeInstance,
  profile: Profile,
  distance: number
) {
  const handles: { delete(): void }[] = []
  function own<T extends { delete(): void }>(handle: T): T {
    handles.push(handle)
    return handle
  }
  try {
    const wire = own(new oc.BRepBuilderAPI_MakeWire())
    if (profile.type === 'circle') {
      const center = own(new oc.gp_Pnt(profile.x, profile.y, 0))
      const axis = own(new oc.gp_Ax2(center, own(new oc.gp_Dir(0, 0, 1))))
      const circle = own(new oc.gp_Circ(axis, profile.radius))
      wire.Add(own(own(new oc.BRepBuilderAPI_MakeEdge(circle)).Edge()))
    } else {
      const points = profile.points.map((p) =>
        own(new oc.gp_Pnt(p.x, p.y, p.z))
      )
      for (let i = 1; i < points.length; i++) {
        const edge = own(
          new oc.BRepBuilderAPI_MakeEdge(points[i - 1], points[i])
        )
        wire.Add(own(edge.Edge()))
        if (!wire.IsDone()) return new Error('Disconnected OpenCascade profile')
      }
    }
    const boundary = own(wire.Wire())
    if (!boundary.Closed())
      return new Error('OpenCascade requires a closed profile')
    const face = own(own(new oc.BRepBuilderAPI_MakeFace(boundary, true)).Face())
    if (!own(new oc.BRepCheck_Analyzer(face)).IsValid())
      return new Error('Invalid OpenCascade profile')
    const direction = own(new oc.gp_Vec(0, 0, distance))
    const prism = own(new oc.BRepPrimAPI_MakePrism(face, direction))
    const solid = own(prism.Shape())
    const properties = own(new oc.GProp_GProps())
    oc.BRepGProp.VolumeProperties(solid, properties, true, false, false)
    return Math.abs(properties.Mass())
  } finally {
    for (const handle of handles.reverse()) handle.delete()
  }
}
