import type { Point3d, ModelingCmd } from '@kittycad/lib'
import type { OpenCascadeInstance, TopoDS_Shape } from 'replicad-opencascadejs'

export type Profile =
  | { type: 'circle'; x: number; y: number; radius: number }
  | { type: 'polygon'; points: Point3d[] }

export type SketchPlane = Extract<ModelingCmd, { type: 'make_plane' }>
export type SolidMesh = {
  positions: Float32Array
  indices: Uint32Array
  normals: Float32Array
}

type OwnHandle = <T extends { delete(): void }>(handle: T) => T

function withHandles<T>(run: (own: OwnHandle) => T): T {
  const handles: { delete(): void }[] = []
  function own<T extends { delete(): void }>(handle: T): T {
    handles.push(handle)
    return handle
  }
  try {
    return run(own)
  } finally {
    for (const handle of handles.reverse()) handle.delete()
  }
}

/** Node indices are local to each OCCT face. Keep face vertices separate at sharp creases. */
function tessellate(
  oc: OpenCascadeInstance,
  solid: TopoDS_Shape
): SolidMesh | Error {
  return withHandles((own) => {
    const mesher = own(
      new oc.BRepMesh_IncrementalMesh(solid, 0.01, true, 0.15, false)
    )
    if (!mesher.IsDone())
      return new Error('Unable to tessellate the OpenCascade solid')
    const faces = own(
      new oc.TopExp_Explorer(solid, oc.TopAbs_ShapeEnum.TopAbs_FACE)
    )
    const positions: number[] = []
    const normals: number[] = []
    const indices: number[] = []
    for (; faces.More(); faces.Next()) {
      withHandles((own) => {
        const shape = own(faces.Current())
        const face = own(oc.TopoDS.Face(shape))
        const location = own(new oc.TopLoc_Location())
        const mesh = own(oc.BRep_Tool.Triangulation(face, location, 0))
        const transform = own(location.Transformation())
        oc.BRepLib_ToolTriangulatedShape.ComputeNormals(face, mesh)
        const reversed =
          face.Orientation() === oc.TopAbs_Orientation.TopAbs_REVERSED
        const sign = reversed ? -1 : 1
        const offset = positions.length / 3 - 1
        for (let i = 1; i <= mesh.NbNodes(); i++) {
          withHandles((own) => {
            const point = own(mesh.Node(i))
            point.Transform(transform)
            positions.push(point.X(), point.Y(), point.Z())
            const normal = own(mesh.Normal(i))
            normal.Transform(transform)
            normals.push(
              sign * normal.X(),
              sign * normal.Y(),
              sign * normal.Z()
            )
          })
        }
        for (let i = 1; i <= mesh.NbTriangles(); i++) {
          const triangle = mesh.Triangle(i)
          try {
            const { theN1, theN2, theN3 } = triangle.Get()
            indices.push(
              offset + theN1,
              offset + (reversed ? theN3 : theN2),
              offset + (reversed ? theN2 : theN3)
            )
          } finally {
            triangle.delete()
          }
        }
      })
    }
    return {
      positions: new Float32Array(positions),
      normals: new Float32Array(normals),
      indices: new Uint32Array(indices),
    }
  })
}

export function buildPrism(
  oc: OpenCascadeInstance,
  profile: Profile,
  plane: SketchPlane,
  distance: number
) {
  return withHandles((own) => {
    const { origin, x_axis: x, y_axis: y } = plane
    const worldPoint = (u: number, v: number) =>
      own(
        new oc.gp_Pnt(
          origin.x + u * x.x + v * y.x,
          origin.y + u * x.y + v * y.y,
          origin.z + u * x.z + v * y.z
        )
      )
    const normal = own(
      new oc.gp_Dir(
        x.y * y.z - x.z * y.y,
        x.z * y.x - x.x * y.z,
        x.x * y.y - x.y * y.x
      )
    )
    const wire = own(new oc.BRepBuilderAPI_MakeWire())
    if (profile.type === 'circle') {
      const center = worldPoint(profile.x, profile.y)
      const axis = own(new oc.gp_Ax2(center, normal))
      const circle = own(new oc.gp_Circ(axis, profile.radius))
      wire.Add(own(own(new oc.BRepBuilderAPI_MakeEdge(circle)).Edge()))
    } else {
      const points = profile.points.map((p) => worldPoint(p.x, p.y))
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
    const direction = own(
      new oc.gp_Vec(
        normal.X() * distance,
        normal.Y() * distance,
        normal.Z() * distance
      )
    )
    const prism = own(new oc.BRepPrimAPI_MakePrism(face, direction))
    const solid = own(prism.Shape())
    const properties = own(new oc.GProp_GProps())
    oc.BRepGProp.VolumeProperties(solid, properties, true, false, false)
    const mesh = tessellate(oc, solid)
    if (mesh instanceof Error) return mesh
    return { volume: Math.abs(properties.Mass()), mesh }
  })
}
