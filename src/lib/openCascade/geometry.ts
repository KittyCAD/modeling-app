import { type Helix, helixWire } from '@src/lib/openCascade/helix'
import { sweepPlacement, sweepBinormal } from '@src/lib/openCascade/sweep'
import { polynomialSection } from '@src/lib/openCascade/loft'
import type { Matrix4 } from 'three'
import type { Region } from '@src/lib/openCascade/regions'
import { entityReferenceKey } from '@src/lib/kcl/scene/entityReference'
import { createEdgeTopology } from '@src/lib/openCascade/edgeTopology'
import type { Point3d, ModelingCmd, ExtrusionFaceInfo } from '@kittycad/lib'
import type {
  OpenCascadeInstance,
  TopoDS_Shape,
  TopoDS_Wire,
  gp_Trsf,
} from 'replicad-opencascadejs'

// Each endpoint owns the incoming segment. A via point selects an arc.
// Spline controls omit the two endpoints shared with neighboring segments.
export type ProfilePoint = Point3d & { via?: Point3d; controls?: Point3d[] }
export type Profile =
  | { type: 'circle'; x: number; y: number; radius: number; start?: number }
  | { type: 'path'; points: ProfilePoint[] }

/** A face attachment tells a subsequent MERGE extrusion which body to edit. */
export type SketchPlane = {
  origin: Point3d
  x_axis: Point3d
  y_axis: Point3d
  support?: { bodyId: string; faceId: string }
}

/** Group faces by their generating profile so each merged extrusion can report its own caps. */
type FaceInfo = ExtrusionFaceInfo & {
  face_id: string
  patternSourceFaceId?: string
  sketchY?: Point3d
  featureId?: string
  supportId?: string
}
export type OwnHandle = <T extends { delete(): void }>(handle: T) => T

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
export function tessellate(
  oc: OpenCascadeInstance,
  solid: TopoDS_Shape,
  baseEdges: { shape: TopoDS_Shape; id: string }[],
  topology: {
    shape: TopoDS_Shape
    info: FaceInfo
  }[],
  allowNewFaces = false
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
    const faceShapes = new Map<string, TopoDS_Shape>()
    // Rebuild the inverse of the picker's source_face_id with the native
    // shape. Merges can reorder or remove faces without changing the body ID.
    const sourceFaces = new Map<string, string | undefined>()
    const boundaries = createEdgeTopology(oc, own, baseEdges)
    for (; faces.More(); faces.Next()) {
      const shape = own(faces.Current())
      const group = withHandles((own) => {
        const info: FaceInfo | undefined =
          topology.find(
            (entry) => !entry.shape.IsNull() && entry.shape.IsSame(shape)
          )?.info ??
          (allowNewFaces
            ? { cap: 'none' as const, face_id: crypto.randomUUID() }
            : undefined)
        if (!info)
          return new Error('Face missing from OpenCascade operation history')
        faceShapes.set(info.face_id, shape)
        const source = info.patternSourceFaceId
        if (source)
          sourceFaces.set(
            source,
            sourceFaces.has(source) ? undefined : info.face_id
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
          : adaptor.GetType() === oc.GeomAbs_SurfaceType.GeomAbs_Plane
            ? own(own(adaptor.Plane()).Position())
            : undefined
        const vector = (
          v: { X(): number; Y(): number; Z(): number },
          scale: number
        ) => [v.X() * scale, v.Z() * scale, -v.Y() * scale]
        const axes = frame && {
          origin: vector(own(frame.Location()), 0.001),
          xAxis: vector(own(frame.XDirection()), 1),
          yAxis: vector(own(frame.YDirection()), 1),
        }
        const surface = cylinder
          ? {
              type: 'cylinder',
              cylinder: { ...axes, radius: cylinder.Radius() * 0.001 },
            }
          : axes
            ? { type: 'plane', plane: axes }
            : undefined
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
    const boundaryData = boundaries.finish()
    const edgeShapes = new Map(
      boundaryData.brep.edges.map((edge, i) => [
        edge.extras.KITTYCAD.uuid,
        boundaries.shapes[i],
      ])
    )
    const native = retainBody(solid, faceShapes, edgeShapes)
    if (native instanceof Error) return native
    return {
      native,
      groups,
      topology: {
        ...boundaryData,
        resolveFace(id: string) {
          if (native.faces.has(id)) return id
          return sourceFaces.get(id)
        },
      },
      positions: new Float32Array(positions),
      normals: new Float32Array(normals),
      indices: new Uint32Array(indices),
    }
  })
}

export function sketchNormal(
  oc: OpenCascadeInstance,
  own: OwnHandle,
  { x_axis: x, y_axis: y }: SketchPlane
) {
  return own(
    new oc.gp_Dir(
      x.y * y.z - x.z * y.y,
      x.z * y.x - x.x * y.z,
      x.x * y.y - x.y * y.x
    )
  )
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
  const normal = sketchNormal(oc, own, plane)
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
      const makeEdge = () => {
        const controls = profile.points[i].controls
        if (controls) {
          const spans = (controls.length + 1) / 3
          const poles = own(
            new oc.NCollection_Array1_gp_Pnt(1, controls.length + 2)
          )
          poles.SetValue(1, points[i - 1])
          controls.forEach((p, j) =>
            poles.SetValue(j + 2, worldPoint(p.x, p.y))
          )
          poles.SetValue(controls.length + 2, points[i])
          const knots = own(new oc.NCollection_Array1_double(1, spans + 1))
          const mult = own(new oc.NCollection_Array1_int(1, spans + 1))
          for (let j = 0; j <= spans; j++) {
            knots.SetValue(j + 1, j)
            mult.SetValue(j + 1, j === 0 || j === spans ? 4 : 3)
          }
          const spline = own(
            new oc.Geom_BSplineCurve(poles, knots, mult, 3, false)
          )
          return own(new oc.BRepBuilderAPI_MakeEdge(spline))
        }
        const via = profile.points[i].via
        const arc = via
          ? own(
              new oc.GC_MakeArcOfCircle(
                points[i - 1],
                worldPoint(via.x, via.y),
                points[i]
              )
            )
          : undefined
        if (arc && !arc.IsDone()) return new Error('Invalid three-point arc')
        return arc
          ? own(new oc.BRepBuilderAPI_MakeEdge(own(arc.Value())))
          : own(new oc.BRepBuilderAPI_MakeEdge(points[i - 1], points[i]))
      }
      const edge = makeEdge()
      if (edge instanceof Error) return edge
      if (!edge.IsDone()) return new Error('Invalid OpenCascade edge')
      const segment = own(edge.Edge())
      wire.Add(segment)
      if (!wire.IsDone()) return new Error('Disconnected OpenCascade profile')
      // MakeWire may copy the edge to join its vertices. Operation history
      // identifies the edge that was added to the wire.
      edges.push(own(wire.Edge()))
    }
  }
  if (!wire.IsDone()) return new Error('Empty OpenCascade profile')
  const boundary = own(wire.Wire())
  return { normal, boundary, edges }
}

// Trimmed ellipsoids need adaptive integration in both spline directions.
// Running it on every singly rational sweep also integrates all unrelated
// faces of the solid on each boolean step.
export function solidProperties(
  oc: OpenCascadeInstance,
  own: OwnHandle,
  shape: TopoDS_Shape
) {
  const props = own(new oc.GProp_GProps())
  const faces = own(
    new oc.TopExp_Explorer(shape, oc.TopAbs_ShapeEnum.TopAbs_FACE)
  )
  for (; faces.More(); faces.Next()) {
    const ellipsoid = withHandles((temp) => {
      const face = temp(oc.TopoDS.Face(temp(faces.Current())))
      const surface = temp(new oc.BRepAdaptor_Surface(face))
      if (
        surface.GetType() !== oc.GeomAbs_SurfaceType.GeomAbs_BSplineSurface ||
        !surface.IsURational() ||
        !surface.IsVRational()
      )
        return false
      const spline = temp(surface.BSpline())
      if (!spline.IsUClosed() || spline.IsVClosed()) return false
      // Each polar row of a sphere collapses to one point. Trimming the face
      // leaves those rows intact on the underlying surface.
      for (const v of [1, spline.NbVPoles()]) {
        const pole = temp(spline.Pole(1, v))
        for (let u = 2; u <= spline.NbUPoles(); u++)
          if (pole.Distance(temp(spline.Pole(u, v))) > oc.Precision.Confusion())
            return false
      }
      return true
    })
    if (!ellipsoid) continue
    const error = oc.BRepGProp.VolumePropertiesGK(
      shape,
      props,
      1e-8,
      true,
      true,
      true,
      false,
      false
    )
    if (error >= 0) return props
    break
  }
  oc.BRepGProp.VolumeProperties(shape, props, true, false, false)
  return props
}

export type Section = {
  sourceSegment?: string
  plane: SketchPlane
  curves: string[]
  frame?: Matrix4
} & ({ profile: Profile } | { region: Region })
type Operation = Extract<
  ModelingCmd,
  { type: 'extrude' | 'revolve' | 'loft' | 'sweep' | 'twist_extrude' }
>

function radians(angle: unknown) {
  if (
    !angle ||
    typeof angle !== 'object' ||
    !('value' in angle) ||
    typeof angle.value !== 'number' ||
    !('unit' in angle)
  )
    return NaN
  if (angle.unit === 'degrees') return (angle.value * Math.PI) / 180
  return angle.unit === 'radians' ? angle.value : NaN
}

// The generated client declares opposite as a string, but KCL also sends
// Rust's externally tagged { Other: length | angle } variant.
function sweepExtent(cmd: Extract<Operation, { type: 'extrude' | 'revolve' }>) {
  const primary = cmd.type === 'extrude' ? cmd.distance : radians(cmd.angle)
  const opposite: unknown = cmd.opposite
  let start = 0,
    span = primary
  if (opposite === 'Symmetric') {
    start = -primary / 2
  } else if (opposite !== undefined && opposite !== 'None') {
    if (!opposite || typeof opposite !== 'object' || !('Other' in opposite))
      return new Error('Invalid opposite extent')
    const other =
      cmd.type === 'extrude' ? opposite.Other : radians(opposite.Other)
    if (typeof other !== 'number' || !Number.isFinite(other))
      return new Error('Invalid opposite extent')
    start = -Math.sign(primary) * other
    span = primary - start
  }
  if (!Number.isFinite(span) || !span)
    return new Error('Expected a nonzero sweep extent')
  if (cmd.type === 'revolve' && Math.abs(span) > 2 * Math.PI + 1e-12)
    return new Error('Revolution exceeds one full turn')
  return { start, span }
}

/** A retained OCCT shape, its renderer geometry and the IDs used to select subshapes. */
export type Body = Exclude<ReturnType<typeof buildBody>, Error> & {
  frame?: Matrix4
  material?: Extract<ModelingCmd, { type: 'object_set_material_params_pbr' }>
}

export function buildBody(
  oc: OpenCascadeInstance,
  sections: Section[],
  cmd: Operation,
  { helix, loopIndex }: { helix?: Helix; loopIndex?: number } = {}
) {
  return withHandles((own) => {
    if (!sections.length || (cmd.type === 'loft' && sections.length < 2))
      return new Error('Missing OpenCascade section')
    const { plane } = sections[0]
    const islands = cmd.type === 'extrude' && sections.length > 1
    const curves = islands
      ? sections.flatMap((section) => section.curves)
      : sections[0].curves
    const curveOffset =
      loopIndex !== undefined && 'region' in sections[0]
        ? sections[0].region.loops
            .slice(0, loopIndex)
            .reduce((sum, loop) => sum + loop.edges.length, 0)
        : 0
    const surface = cmd.body_type === 'surface'
    function sectionWire(section: Section) {
      if ('profile' in section)
        return buildProfileWire(oc, own, section.profile, section.plane)
      const loops =
        loopIndex === undefined
          ? section.region.loops
          : [section.region.loops[loopIndex]]
      if (
        loops.length > 1 &&
        (surface || cmd.type === 'loft' || section !== sections[0])
      )
        return new Error(
          'Regions with holes require a solid extrusion, revolution or sweep profile'
        )
      return {
        normal: sketchNormal(oc, own, section.plane),
        boundary: loops[0].wire,
        edges: loops.flatMap((loop) => loop.edges.map((e) => e.edge)),
      }
    }
    const wire = sectionWire(sections[0])
    if (wire instanceof Error) return wire
    const { normal, boundary } = wire
    let reversedLoft = false
    let edges = wire.edges
    if (!surface && !boundary.Closed())
      return new Error('OpenCascade requires a closed solid profile')
    let source: TopoDS_Shape = boundary
    if (islands) {
      // One KCL body can contain several sheets or disconnected solids.
      // Sweep them together so the prism records every generating edge.
      const compound = own(new oc.TopoDS_Compound())
      const builder = own(new oc.TopoDS_Builder())
      builder.MakeCompound(compound)
      edges = []
      for (const section of sections) {
        const part = section === sections[0] ? wire : sectionWire(section)
        if (part instanceof Error) return part
        if (surface) builder.Add(compound, part.boundary)
        else if ('region' in section) builder.Add(compound, section.region.face)
        else return new Error('Expected a bounded extrusion region')
        edges.push(...part.edges)
      }
      source = compound
    } else if (!surface) {
      if ('region' in sections[0]) source = sections[0].region.face
      else {
        const face = own(new oc.BRepBuilderAPI_MakeFace(boundary, true))
        if (!face.IsDone()) return new Error('Invalid OpenCascade face')
        source = own(face.Face())
      }
    }
    if (!own(new oc.BRepCheck_Analyzer(source)).IsValid())
      return new Error('Invalid OpenCascade profile')
    // Move the profile and its generating edges together. A single sweep
    // leaves no seam at the sketch plane and keeps wall history selectable.
    function moveProfile(transform: gp_Trsf) {
      const move = own(new oc.BRepBuilderAPI_Transform(source, transform, true))
      source = own(move.Shape())
      edges = edges.map((edge) =>
        own(oc.TopoDS.Edge(own(move.ModifiedShape(edge))))
      )
    }
    function construct() {
      switch (cmd.type) {
        case 'extrude': {
          const extent = sweepExtent(cmd)
          if (extent instanceof Error) return extent
          const alongNormal = (d: number) =>
            own(new oc.gp_Vec(normal.X() * d, normal.Y() * d, normal.Z() * d))
          if (extent.start) {
            const transform = own(new oc.gp_Trsf())
            transform.SetTranslation(alongNormal(extent.start))
            moveProfile(transform)
          }
          return own(
            new oc.BRepPrimAPI_MakePrism(source, alongNormal(extent.span))
          )
        }
        case 'revolve': {
          const world = (v: Point3d, origin: boolean) =>
            (['x', 'y', 'z'] as const).map((k) =>
              cmd.axis_is_2d
                ? (origin ? plane.origin[k] : 0) +
                  plane.x_axis[k] * v.x +
                  plane.y_axis[k] * v.y
                : v[k]
            )
          const [x, y, z] = world(cmd.origin, true)
          const [a, b, c] = world(cmd.axis, false)
          const axis = own(
            new oc.gp_Ax1(
              own(new oc.gp_Pnt(x, y, z)),
              own(new oc.gp_Dir(a, b, c))
            )
          )
          const extent = sweepExtent(cmd)
          if (extent instanceof Error) return extent
          if (extent.start) {
            const transform = own(new oc.gp_Trsf())
            transform.SetRotation(axis, extent.start)
            moveProfile(transform)
          }
          // With three arguments the WASM binding selects the full-turn
          // overload and treats the angle as the copy flag.
          return own(
            new oc.BRepPrimAPI_MakeRevol(source, axis, extent.span, true)
          )
        }
        case 'twist_extrude': {
          // Match Zoo's quadratic loft and section count. Preserve the start
          // of every wire so OCCT cannot realign away the rotation.
          const angle = radians(cmd.total_rotation_angle)
          const step = Math.min(
            90,
            Math.max(
              4,
              Math.trunc(
                cmd.angle_step_size?.unit === 'radians'
                  ? (cmd.angle_step_size.value * 180) / Math.PI
                  : (cmd.angle_step_size?.value ?? 15)
              )
            )
          )
          const count = Math.max(
            2,
            Math.ceil(Math.abs((angle * 180) / Math.PI) / step)
          )
          if (!cmd.distance || !Number.isFinite(count) || count > 4096)
            return new Error('Invalid twist extent')
          const c = cmd.center_2d ?? { x: 0, y: 0 }
          const coord = (k: 'x' | 'y' | 'z') =>
            plane.origin[k] + plane.x_axis[k] * c.x + plane.y_axis[k] * c.y
          const center = own(new oc.gp_Pnt(coord('x'), coord('y'), coord('z')))
          const axis = own(new oc.gp_Ax1(center, normal))
          const loft = own(
            new oc.BRepOffsetAPI_ThruSections(!surface, false, cmd.tolerance)
          )
          loft.SetMaxDegree(2)
          loft.CheckCompatibility(false)
          loft.SetMutableInput(false)
          loft.AddWire(boundary)
          for (let i = 1; i < count; i++) {
            const t = i / (count - 1)
            const transform = own(new oc.gp_Trsf())
            transform.SetRotation(axis, angle * t)
            const move = own(new oc.gp_Trsf())
            const d = cmd.distance * t
            move.SetTranslation(
              own(new oc.gp_Vec(d * normal.X(), d * normal.Y(), d * normal.Z()))
            )
            move.Multiply(transform)
            const copy = own(
              new oc.BRepBuilderAPI_Transform(boundary, move, true)
            )
            loft.AddWire(own(oc.TopoDS.Wire(own(copy.Shape()))))
          }
          loft.Build()
          return loft
        }
        case 'loft': {
          const profiles: { boundary: TopoDS_Wire; edges: TopoDS_Shape[] }[] =
            []
          for (const [i, section] of sections.entries()) {
            const next = i === 0 ? wire : sectionWire(section)
            if (next instanceof Error) return next
            const profile = cmd.bez_approximate_rational
              ? polynomialSection(oc, own, next.edges)
              : next
            if (profile instanceof Error) return profile
            if (i === 0) edges = profile.edges
            profiles.push(profile)
          }
          // OCCT uses the first wire to establish the loft seams. A
          // segmented airfoil can guide the split of a circular root.
          // Keep the KCL edge history in the original section order.
          const first = sections[0]
          const matched =
            first.sourceSegment &&
            sections.every(
              (s) =>
                s.sourceSegment === first.sourceSegment &&
                s.curves.length === first.curves.length
            )
          const build = (reverse: boolean) => {
            const loft = own(
              new oc.BRepOffsetAPI_ThruSections(
                !surface,
                cmd.v_degree === 1,
                cmd.tolerance
              )
            )
            if (cmd.v_degree > 1) loft.SetMaxDegree(cmd.v_degree)
            // Cloned sections already identify which edges correspond.
            if (matched) {
              loft.CheckCompatibility(false)
              loft.SetMutableInput(false)
            }
            for (const profile of reverse ? profiles.toReversed() : profiles)
              loft.AddWire(profile.boundary)
            loft.Build()
            return loft
          }
          const loft = build(false)
          if (
            !loft.IsDone() &&
            profiles[0].edges.length === 1 &&
            profiles.at(-1)!.edges.length > 1
          ) {
            reversedLoft = true
            return build(true)
          }
          return loft
        }
        case 'sweep': {
          if (helix) {
            const path = helixWire(oc, own, helix)
            if (path instanceof Error) return path
            if (
              'region' in sections[0] &&
              sections[0].region.loops.length !== 1
            )
              return new Error('Helical sweeps require a single profile loop')
            let profile = boundary
            if (
              cmd.translate_profile_to_path ||
              cmd.orient_profile_perpendicular
            ) {
              const placement = sweepPlacement(
                oc,
                own,
                cmd,
                plane,
                undefined,
                path.edge
              )
              if (placement instanceof Error) return placement
              const move = own(
                new oc.BRepBuilderAPI_Transform(boundary, placement, true)
              )
              profile = own(oc.TopoDS.Wire(own(move.Shape())))
              edges = edges.map((edge) =>
                own(oc.TopoDS.Edge(own(move.ModifiedShape(edge))))
              )
            }
            const pipe = own(new oc.BRepOffsetAPI_MakePipeShell(path.wire))
            pipe.SetMode(true)
            pipe.SetMaxSegments(
              Math.max(100, Math.ceil(Math.abs(helix.revolutions) * 16))
            )
            pipe.Add(profile, false, false)
            pipe.Build()
            if (!pipe.IsDone() || (!surface && !pipe.MakeSolid()))
              return new Error('OpenCascade could not sweep this helix')
            return pipe
          }
          const path = sectionWire(sections[1])
          if (path instanceof Error) return path
          if (
            cmd.relative_to ||
            cmd.translate_profile_to_path ||
            cmd.orient_profile_perpendicular
          ) {
            const placement = sweepPlacement(
              oc,
              own,
              cmd,
              plane,
              sections[1].plane,
              path.edges[0]
            )
            if (placement instanceof Error) return placement
            moveProfile(placement)
          }
          return own(new oc.BRepOffsetAPI_MakePipe(path.boundary, source))
        }
      }
    }
    const builder = construct()
    if (builder instanceof Error) return builder
    if (!builder.IsDone())
      return new Error('OpenCascade could not construct the requested body')
    const solid = own(builder.Shape())
    if (solid.IsNull() || !own(new oc.BRepCheck_Analyzer(solid)).IsValid())
      return new Error('Invalid OpenCascade body')
    const properties = surface ? undefined : solidProperties(oc, own, solid)
    const topology = [
      {
        shape: own(reversedLoft ? builder.LastShape() : builder.FirstShape()),
        info: { cap: 'bottom' as const, face_id: crypto.randomUUID() },
      },
      {
        shape: own(reversedLoft ? builder.FirstShape() : builder.LastShape()),
        info: { cap: 'top' as const, face_id: crypto.randomUUID() },
      },
    ]
    const caps = islands
      ? topology.flatMap(({ shape, info }) => {
          const faces = own(
            new oc.TopExp_Explorer(shape, oc.TopAbs_ShapeEnum.TopAbs_FACE)
          )
          const groups = []
          for (; faces.More(); faces.Next()) {
            groups.push({
              shape: own(faces.Current()),
              info: { ...info, face_id: crypto.randomUUID() },
            })
          }
          return groups
        })
      : topology
    const walls = edges.flatMap((edge, i) => {
      const generated = own(builder.Generated(edge))
      // Ruled lofts and segmented sweeps can generate several faces per edge.
      // Consume a copy because the history list belongs to the builder.
      const parts = own(new oc.NCollection_List_TopoDS_Shape())
      own(parts.Assign(generated))
      const walls = []
      while (!parts.IsEmpty()) {
        const shape = own(parts.First())
        if (shape.ShapeType() === oc.TopAbs_ShapeEnum.TopAbs_FACE)
          walls.push({
            shape,
            info: {
              cap: 'none' as const,
              curve_id: curves[curveOffset + i],
              face_id: crypto.randomUUID(),
            },
          })
        parts.RemoveFirst()
      }
      return walls
    })
    const capUp =
      cmd.type === 'extrude'
        ? plane.y_axis
        : cmd.type === 'sweep' && cmd.relative_to && sections[1]
          ? sweepBinormal(sections[1].plane)
          : undefined
    // A cutter can divide one source segment into several selectable edges.
    const seen = new Set<string>()
    const mesh = tessellate(
      oc,
      solid,
      edges.map((edge, i) => {
        const segment = curves[curveOffset + i]
        const id = seen.has(segment) ? crypto.randomUUID() : segment
        seen.add(segment)
        return { shape: edge, id }
      }),
      [...caps, ...walls].map(({ shape, info }) => ({
        shape,
        info: {
          ...info,
          featureId: curves[0],
          sketchY:
            info.cap !== 'none'
              ? capUp
              : cmd.type === 'extrude'
                ? { x: normal.X(), y: normal.Y(), z: normal.Z() }
                : undefined,
        },
      }))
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
    // Follow each bottom loop separately. The sign tells which neighbor
    // meets the end of the original segment when the cap reverses its use.
    const neighbors = new Map<string, { next: string; previous: string }>()
    if (cmd.type === 'extrude' && !surface) {
      for (const cap of mesh.groups) {
        if (cap.info.cap !== 'bottom') continue
        const { brep, references } = mesh.topology
        for (const [loop] of cap.loops) {
          const uses = brep.loops[loop].edges
          if (uses.length < 2) continue
          const ids = uses.map(([i]) =>
            references
              .get(brep.edges[i].extras.KITTYCAD.uuid)
              ?.side_faces?.find((id) => id !== cap.info.face_id)
          )
          uses.forEach(([, sign], i) => {
            const id = ids[i]
            const next = ids[(i + sign + ids.length) % ids.length]
            const previous = ids[(i - sign + ids.length) % ids.length]
            if (id && next && previous) neighbors.set(id, { next, previous })
          })
        }
      }
    }
    const capEdge = (wall: string, end: 'bottom' | 'top') => {
      for (const { info } of caps) {
        if (info.cap !== end) continue
        const edge = edgeBetween(wall, info.face_id)
        if (edge) return edge
      }
    }
    const adjacency =
      surface || cmd.type !== 'extrude'
        ? []
        : walls.map(({ info }) => {
            const wall = info.face_id
            const adjacent = neighbors.get(wall)
            return {
              original_info: capEdge(wall, 'bottom'),
              opposite_info: capEdge(wall, 'top'),
              adjacent_info: adjacent
                ? edgeBetween(wall, adjacent.next)
                : undefined,
              previous_adjacent_info: adjacent
                ? edgeBetween(wall, adjacent.previous)
                : undefined,
            }
          })
    return {
      ...(helix ? { helical: true } : {}),
      volume: properties ? Math.abs(properties.Mass()) : undefined,
      surface,
      mesh,
      adjacency,
    }
  })
}

// Oriented returns an independent handle to the same underlying OCCT topology.
// Only the current body and its selectable subshapes outlive tessellation.
function retainBody(
  body: TopoDS_Shape,
  faces: Map<string, TopoDS_Shape>,
  edges: Map<string, TopoDS_Shape>
) {
  const owned: TopoDS_Shape[] = []
  function retain(shape: TopoDS_Shape) {
    const copy = shape.Oriented(shape.Orientation())
    owned.push(copy)
    return copy
  }
  const copyMap = (items: Map<string, TopoDS_Shape>) =>
    new Map([...items].map(([id, shape]) => [id, retain(shape)]))
  const dispose = () => {
    for (const handle of owned.splice(0)) handle.delete()
  }
  try {
    return {
      shape: retain(body),
      faces: copyMap(faces),
      edges: copyMap(edges),
      dispose,
    }
  } catch (error) {
    dispose()
    return new Error('Could not retain OpenCascade body', { cause: error })
  }
}
