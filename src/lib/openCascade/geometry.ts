import { entityReferenceKey } from '@src/lib/kcl/scene/entityReference'
import { createEdgeTopology } from '@src/lib/openCascade/edgeTopology'
import type { Point3d, ModelingCmd, ExtrusionFaceInfo } from '@kittycad/lib'
import type { OpenCascadeInstance, TopoDS_Shape } from 'replicad-opencascadejs'

export type Profile =
  | { type: 'circle'; x: number; y: number; radius: number }
  | { type: 'polygon'; points: Point3d[] }

export type SketchPlane = Extract<ModelingCmd, { type: 'make_plane' }>
type OwnHandle = <T extends { delete(): void }>(handle: T) => T

export function withHandles<T>(run: (own: OwnHandle) => T): T {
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
  solid: TopoDS_Shape,
  baseEdges: { shape: TopoDS_Shape; id: string }[],
  topology: {
    shape: TopoDS_Shape
    info: ExtrusionFaceInfo & { face_id: string }
  }[]
) {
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
    const groups = []
    const boundaries = createEdgeTopology(oc, own, baseEdges)
    for (; faces.More(); faces.Next()) {
      const group = withHandles((own) => {
        const shape = own(faces.Current())
        const info = topology.find((entry) => entry.shape.IsSame(shape))?.info
        if (!info)
          return new Error(
            'Extrusion face missing from OpenCascade prism history'
          )
        const first = indices.length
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
        const adaptor = own(new oc.BRepAdaptor_Surface(face))
        const cylinder =
          adaptor.GetType() === oc.GeomAbs_SurfaceType.GeomAbs_Cylinder
            ? own(adaptor.Cylinder())
            : undefined
        const frame = cylinder
          ? own(cylinder.Position())
          : own(own(adaptor.Plane()).Position())
        const vector = (
          v: { X(): number; Y(): number; Z(): number },
          scale: number
        ) => [v.X() * scale, v.Z() * scale, -v.Y() * scale]
        const axes = {
          origin: vector(own(frame.Location()), 0.001),
          xAxis: vector(own(frame.XDirection()), 1),
          yAxis: vector(own(frame.YDirection()), 1),
        }
        const surface = cylinder
          ? {
              type: 'cylinder',
              cylinder: { ...axes, radius: cylinder.Radius() * 0.001 },
            }
          : { type: 'plane', plane: axes }
        const loops = boundaries.faceLoops(face, info.face_id)
        if (loops instanceof Error) return loops
        return {
          first,
          count: indices.length - first,
          info,
          surface,
          orientation: sign,
          loops,
        }
      })
      if (group instanceof Error) return group
      groups.push(group)
    }
    return {
      groups,
      topology: boundaries.finish(),
      positions: new Float32Array(positions),
      normals: new Float32Array(normals),
      indices: new Uint32Array(indices),
    }
  })
}

export function buildProfileWire(
  oc: OpenCascadeInstance,
  own: OwnHandle,
  profile: Profile,
  plane: SketchPlane
) {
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
  const edges = []
  if (profile.type === 'circle') {
    const center = worldPoint(profile.x, profile.y)
    const axis = own(new oc.gp_Ax2(center, normal))
    const circle = own(new oc.gp_Circ(axis, profile.radius))
    edges.push(own(own(new oc.BRepBuilderAPI_MakeEdge(circle)).Edge()))
    wire.Add(edges[0])
  } else {
    const points = profile.points.map((p) => worldPoint(p.x, p.y))
    for (let i = 1; i < points.length; i++) {
      const edge = own(new oc.BRepBuilderAPI_MakeEdge(points[i - 1], points[i]))
      const segment = own(edge.Edge())
      wire.Add(segment)
      if (!wire.IsDone()) return new Error('Disconnected OpenCascade profile')
      // MakeWire may copy the edge to join its vertices. Prism history
      // identifies the edge that was added to the wire.
      edges.push(own(wire.Edge()))
    }
  }
  const boundary = own(wire.Wire())
  return { normal, boundary, edges }
}

export function buildPrism(
  oc: OpenCascadeInstance,
  profile: Profile,
  plane: SketchPlane,
  distance: number,
  curves: string[]
) {
  return withHandles((own) => {
    const profileWire = buildProfileWire(oc, own, profile, plane)
    if (profileWire instanceof Error) return profileWire
    const { normal, boundary, edges } = profileWire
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
    const topology = [
      {
        shape: own(prism.FirstShape()),
        info: { cap: 'bottom' as const, face_id: crypto.randomUUID() },
      },
      {
        shape: own(prism.LastShape()),
        info: { cap: 'top' as const, face_id: crypto.randomUUID() },
      },
    ]
    const walls = edges.map((edge, i) => ({
      shape: own(own(prism.Generated(edge)).First()),
      info: {
        cap: 'none' as const,
        curve_id: curves[i],
        face_id: crypto.randomUUID(),
      },
    }))
    const mesh = tessellate(
      oc,
      solid,
      edges.map((edge, i) => ({
        shape: own(prism.FirstShape(edge)),
        id: curves[i],
      })),
      [...topology, ...walls]
    )
    if (mesh instanceof Error) return mesh
    // Each profile segment owns a bottom and top edge. Its terminal vertex
    // generates the edge shared with the next wall on a polygonal prism.
    const edgeBetween = (a: string, b: string) => {
      const uuid = mesh.topology.ids.get(
        entityReferenceKey({ type: 'edge', side_faces: [a, b] })!
      )
      return uuid ? { edge_id: uuid, faces: [a, b] } : undefined
    }
    const adjacency = walls.map(({ info }, i) => {
      const wall = info.face_id
      return {
        original_info: edgeBetween(wall, topology[0].info.face_id),
        opposite_info: edgeBetween(wall, topology[1].info.face_id),
        adjacent_info:
          walls.length > 1
            ? edgeBetween(wall, walls[(i + 1) % walls.length].info.face_id)
            : undefined,
        previous_adjacent_info:
          walls.length > 1
            ? edgeBetween(
                wall,
                walls[(i + walls.length - 1) % walls.length].info.face_id
              )
            : undefined,
      }
    })
    return { volume: Math.abs(properties.Mass()), mesh, adjacency }
  })
}
