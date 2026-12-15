import type { OpenCascadeInstance } from 'replicad-opencascadejs'
import { Vector3 } from 'three'
import {
  withHandles,
  type Body,
  type SketchPlane,
} from '@src/lib/openCascade/geometry'

// The native surface determines the current location and outward normal even
// after cuts. The generating sketch fixes the in-plane rotation of a planar face.
export function facePlane(
  oc: OpenCascadeInstance,
  bodies: Map<string, Body>,
  faceId: string
): SketchPlane | Error | undefined {
  for (const [parentId, body] of bodies) {
    const shape = body.mesh.native.faces.get(faceId)
    if (!shape) continue
    return withHandles((own) => {
      const face = own(oc.TopoDS.Face(shape))
      const surface = own(new oc.BRepAdaptor_Surface(face))
      if (surface.GetType() !== oc.GeomAbs_SurfaceType.GeomAbs_Plane)
        return undefined
      const plane = own(surface.Plane())
      const point = own(plane.Location())
      const axis = own(own(plane.Axis()).Direction())
      const normal = new Vector3(axis.X(), axis.Y(), axis.Z())
      if (face.Orientation() === oc.TopAbs_Orientation.TopAbs_REVERSED)
        normal.negate()
      const up = body.mesh.groups.find((g) => g.info.face_id === faceId)?.info
        .sketchY
      const y = up ? new Vector3(up.x, up.y, up.z) : new Vector3(0, 0, 1)
      y.projectOnPlane(normal)
      if (y.lengthSq() < 1e-16) y.set(0, 1, 0).projectOnPlane(normal)
      if (y.lengthSq() < 1e-16) y.set(1, 0, 0).projectOnPlane(normal)
      y.normalize()
      const origin = normal
        .clone()
        .multiplyScalar(
          normal.dot(new Vector3(point.X(), point.Y(), point.Z()))
        )
      return {
        origin,
        x_axis: y.clone().cross(normal),
        y_axis: y,
        support: { bodyId: parentId, faceId },
      }
    })
  }
  return new Error('Unknown OpenCascade sketch face')
}

export function planeData({ origin, x_axis, y_axis }: SketchPlane) {
  return {
    origin,
    x_axis,
    y_axis,
    z_axis: new Vector3().crossVectors(x_axis, y_axis),
  }
}

export function faceCenter(
  oc: OpenCascadeInstance,
  bodies: Map<string, Body>,
  faceId: string
) {
  for (const body of bodies.values()) {
    const face = body.mesh.native.faces.get(faceId)
    if (!face) continue
    return withHandles((own) => {
      const props = own(new oc.GProp_GProps())
      oc.BRepGProp.SurfaceProperties(face, props, false, false)
      const point = own(props.CentreOfMass())
      return { x: point.X(), y: point.Y(), z: point.Z() }
    })
  }
  return new Error('Unknown OpenCascade camera face')
}
