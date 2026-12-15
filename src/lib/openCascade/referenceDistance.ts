import {
  entityReferenceKey,
  getEntityRefId,
} from '@src/lib/kcl/scene/entityReference'
import type { ExtrudeReference, Point3d } from '@kittycad/lib'
import type { OpenCascadeInstance } from 'replicad-opencascadejs'
import { Vector3 } from 'three'
import {
  buildProfileWire,
  withHandles,
  type Body,
  type Section,
  type SketchPlane,
} from '@src/lib/openCascade/geometry'
import { planeData } from '@src/lib/openCascade/facePlane'

/** Zoo resolves a reference to one signed distance along the profile normal.
 * An entity contributes its closest point to the profile's bounding box center. */
export function referenceDistance(
  oc: OpenCascadeInstance,
  section: Section,
  reference: ExtrudeReference,
  planes: Map<string, SketchPlane>,
  bodies: Map<string, Body>
) {
  const { origin, x_axis, y_axis, z_axis } = planeData(section.plane)
  const normal = z_axis.normalize()
  const height = (p: Point3d) => new Vector3().subVectors(p, origin).dot(normal)
  if ('point' in reference) return height(reference.point.point)
  return withHandles((own) => {
    const bounds = own(new oc.Bnd_Box())
    if ('region' in section)
      oc.BRepBndLib.AddOptimal(section.region.face, bounds, false, false)
    else {
      const wire = buildProfileWire(oc, own, section.profile, section.plane)
      if (wire instanceof Error) return wire
      oc.BRepBndLib.AddOptimal(wire.boundary, bounds, false, false)
    }
    const low = own(bounds.CornerMin()),
      high = own(bounds.CornerMax())
    const center = new Vector3(
      low.X() + high.X(),
      low.Y() + high.Y(),
      low.Z() + high.Z()
    ).multiplyScalar(0.5)
    if ('axis' in reference) {
      const { axis, point } = reference.axis
      const direction = new Vector3().copy(axis).normalize()
      const offset = new Vector3()
        .copy(point ?? { x: 0, y: 0, z: 0 })
        .sub(center)
      // Match Zoo's choice of the first nonzero local direction component.
      const along = Math.abs(direction.dot(x_axis)) > 1e-10 ? x_axis : y_axis
      const component = direction.dot(along)
      if (Math.abs(component) < 1e-10)
        return new Error(
          'Reference axis is parallel to the extrusion direction'
        )
      return (
        offset.dot(normal) -
        (direction.dot(normal) * offset.dot(along)) / component
      )
    }
    const { entity_id, entity_reference: ref } = reference.entity_reference
    const id =
      ref?.type === 'edge'
        ? [...bodies.values()]
            .map((body) => body.mesh.topology.ids.get(entityReferenceKey(ref)!))
            .find(Boolean)
        : ref
          ? getEntityRefId(ref)
          : entity_id
    if (!id) return new Error('Expected an extrusion reference ID')
    const plane = planes.get(id)
    if (plane) {
      const n = planeData(plane).z_axis.normalize()
      return height(
        center.addScaledVector(
          n,
          new Vector3().subVectors(plane.origin, center).dot(n)
        )
      )
    }
    for (const {
      mesh: { native },
    } of bodies.values()) {
      const shape = native.faces.get(id) ?? native.edges.get(id)
      if (!shape) continue
      const p = own(new oc.gp_Pnt(center.x, center.y, center.z))
      const distance = own(new oc.BRepExtrema_DistShapeShape())
      distance.LoadS1(own(own(new oc.BRepBuilderAPI_MakeVertex(p)).Vertex()))
      distance.LoadS2(shape)
      distance.Perform()
      if (!distance.IsDone() || !distance.NbSolution())
        return new Error('Could not locate the extrusion reference')
      const closest = own(distance.PointOnShape2(1))
      return height({ x: closest.X(), y: closest.Y(), z: closest.Z() })
    }
    return new Error('Unknown extrusion reference')
  })
}
