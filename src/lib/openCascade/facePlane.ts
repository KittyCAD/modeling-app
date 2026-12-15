import type {
  BRepAdaptor_Surface,
  OpenCascadeInstance,
} from 'replicad-opencascadejs'
import type { RegionLoop } from '@src/lib/openCascade/regions'
import { Vector3 } from 'three'
import {
  withHandles,
  type Body,
  type OwnHandle,
  type Section,
  type SketchPlane,
} from '@src/lib/openCascade/geometry'

// Loft walls can be represented as splines even when flat. The tangent
// frame gives the oriented normal. Every pole must share that plane, since
// a curved surface can have the same tangent at its center.
function supportPlane(
  oc: OpenCascadeInstance,
  own: OwnHandle,
  surface: BRepAdaptor_Surface
) {
  if (surface.GetType() === oc.GeomAbs_SurfaceType.GeomAbs_Plane) {
    const plane = own(surface.Plane())
    const point = own(plane.Location())
    const axis = own(own(plane.Axis()).Direction())
    return { point, normal: new Vector3(axis.X(), axis.Y(), axis.Z()) }
  }
  if (surface.GetType() !== oc.GeomAbs_SurfaceType.GeomAbs_BSplineSurface)
    return
  const spline = own(surface.BSpline())
  const u = own(new oc.gp_Vec())
  const v = own(new oc.gp_Vec())
  const point = own(new oc.gp_Pnt())
  spline.D1(
    (surface.FirstUParameter() + surface.LastUParameter()) / 2,
    (surface.FirstVParameter() + surface.LastVParameter()) / 2,
    point,
    u,
    v
  )
  const normal = new Vector3(u.X(), u.Y(), u.Z())
    .cross(new Vector3(v.X(), v.Y(), v.Z()))
    .normalize()
  if (!normal.lengthSq()) return
  const tolerance = oc.Precision.Confusion()
  const offset = new Vector3()
  for (let i = 1; i <= spline.NbUPoles(); i++) {
    for (let j = 1; j <= spline.NbVPoles(); j++) {
      const pole = own(spline.Pole(i, j))
      offset.set(
        pole.X() - point.X(),
        pole.Y() - point.Y(),
        pole.Z() - point.Z()
      )
      if (Math.abs(offset.dot(normal)) > tolerance) return
    }
  }
  return { point, normal }
}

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
      const support = supportPlane(oc, own, surface)
      if (!support) return undefined
      const { point, normal } = support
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

// A picked face already owns its trimmed wires, including bores and split edges.
// Preserve those native shapes so the prism can trace each wall to its edge.
export function faceSection(
  oc: OpenCascadeInstance,
  retain: OwnHandle,
  bodies: Map<string, Body>,
  id: string
): Section | Error {
  const plane = facePlane(oc, bodies, id)
  if (plane instanceof Error) return plane
  if (!plane?.support) return new Error('Extrude requires a planar face')
  const native = bodies.get(plane.support.bodyId)?.mesh.native
  const shape = native?.faces.get(id)
  if (!native || !shape) return new Error('Unknown extrusion face')
  return withHandles((own) => {
    const face = retain(oc.TopoDS.Face(shape))
    const outer = own(oc.BRepTools.OuterWire(face))
    const loops: RegionLoop[] = []
    const wires = own(
      new oc.TopExp_Explorer(face, oc.TopAbs_ShapeEnum.TopAbs_WIRE)
    )
    const sources = [...native.edges]
    for (; wires.More(); wires.Next()) {
      const wire = retain(oc.TopoDS.Wire(own(wires.Current())))
      const found = own(
        new oc.TopExp_Explorer(wire, oc.TopAbs_ShapeEnum.TopAbs_EDGE)
      )
      const edges = []
      for (; found.More(); found.Next()) {
        const edge = retain(oc.TopoDS.Edge(own(found.Current())))
        const segment =
          sources.find(([, source]) => edge.IsSame(source))?.[0] ??
          crypto.randomUUID()
        edges.push({ edge, segment })
      }
      if (wire.IsSame(outer)) loops.unshift({ wire, edges })
      else loops.push({ wire, edges })
    }
    if (!loops.length) return new Error('Missing extrusion face boundary')
    return {
      plane,
      region: { face, loops, id },
      curves: loops.flatMap((loop) => loop.edges.map((e) => e.segment)),
    }
  })
}
