import type { ModelingCmd, ExtrusionFaceInfo } from '@kittycad/lib'
import { Vector3 } from 'three'
import type {
  OpenCascadeInstance,
  TopoDS_Shape,
  BRepBuilderAPI_MakeShape,
} from 'replicad-opencascadejs'
import { entityReferenceKey } from '@src/lib/kcl/scene/entityReference'
import {
  solidProperties,
  type Body,
  type OwnHandle,
  withHandles,
  tessellate,
} from '@src/lib/openCascade/geometry'

type Modification = Extract<
  ModelingCmd,
  {
    type:
      | 'solid3d_cut_edges'
      | 'solid3d_cut_edge_references'
      | 'solid3d_shell_face'
  }
>

// The 3D offset can fail at tangent arcs or return the unchanged extrusion.
// For a right prism, an inward offset of its opening swept toward the other
// cap removes the same cavity. An inset may split into several pockets.
function cutInsetPockets(
  oc: OpenCascadeInstance,
  own: OwnHandle,
  body: Body,
  opening: string,
  thickness: number
) {
  const { native, groups } = body.mesh
  const caps = groups.filter((g) => g.info.cap !== 'none')
  const cap = caps.find((g) => g.info.face_id === opening)
  const floor = caps.find((g) => g.info.face_id !== opening)
  if (
    !body.adjacency.length ||
    caps.length !== 2 ||
    !cap ||
    !floor ||
    cap.loops.length !== 1 ||
    !(thickness > 0)
  )
    return
  const face = own(oc.TopoDS.Face(native.faces.get(opening)!))
  const plane = own(new oc.BRepAdaptor_Surface(face))
  if (plane.GetType() !== oc.GeomAbs_SurfaceType.GeomAbs_Plane) return
  function center(shape: TopoDS_Shape) {
    const props = own(new oc.GProp_GProps())
    oc.BRepGProp.SurfaceProperties(shape, props, false, false)
    const point = own(props.CentreOfMass())
    return new Vector3(point.X(), point.Y(), point.Z())
  }
  const across = center(native.faces.get(floor.info.face_id)!).sub(center(face))
  const axis = own(own(own(plane.Plane()).Axis()).Direction())
  const normal = new Vector3(axis.X(), axis.Y(), axis.Z())
  const depth = across.dot(normal)
  if (
    Math.abs(depth) <= thickness ||
    across.cross(normal).length() > oc.Precision.Confusion()
  )
    return
  normal.multiplyScalar(depth - Math.sign(depth) * thickness)
  const sweep = own(new oc.gp_Vec(normal.x, normal.y, normal.z))
  const inset = own(
    new oc.BRepOffsetAPI_MakeOffset(
      face,
      oc.GeomAbs_JoinType.GeomAbs_Arc,
      false
    )
  )
  inset.Perform(-thickness)
  if (!inset.IsDone()) return
  const tools = own(new oc.NCollection_List_TopoDS_Shape())
  const wires = own(
    new oc.TopExp_Explorer(own(inset.Shape()), oc.TopAbs_ShapeEnum.TopAbs_WIRE)
  )
  for (; wires.More(); wires.Next()) {
    const wire = own(oc.TopoDS.Wire(own(wires.Current())))
    if (!wire.Closed()) return
    const profile = own(new oc.BRepBuilderAPI_MakeFace(wire, true))
    if (!profile.IsDone()) return
    const pocket = own(new oc.BRepPrimAPI_MakePrism(own(profile.Face()), sweep))
    if (!pocket.IsDone()) return
    own(tools.Append(own(pocket.Shape())))
  }
  if (tools.IsEmpty()) return
  const args = own(new oc.NCollection_List_TopoDS_Shape())
  own(args.Append(native.shape))
  const cut = own(new oc.BRepAlgoAPI_Cut())
  cut.SetArguments(args)
  cut.SetTools(tools)
  cut.SetNonDestructive(true)
  cut.Build()
  return cut
}

/** A tag can name the source face or a face already local to this instance. */
export function patternFaceResolver(body: Body) {
  const copies = new Map<string, string | undefined>()
  for (const { info } of body.mesh.groups) {
    const source = info.patternSourceFaceId
    if (source)
      copies.set(source, copies.has(source) ? undefined : info.face_id)
  }
  return (id: string) => (body.mesh.native.faces.has(id) ? id : copies.get(id))
}

/** Build a replacement before releasing the previous shape. Failed edits leave the original selectable. */
export function modifyBody(
  oc: OpenCascadeInstance,
  body: Body,
  id: string,
  cmd: Modification
): Body | Error {
  return withHandles((own) => {
    const { native, topology } = body.mesh
    const generated: { shape: TopoDS_Shape; id: string }[] = []
    function construct() {
      if (cmd.type === 'solid3d_shell_face') {
        if (cmd.hollow || !cmd.face_ids.length || !cmd.shell_thickness)
          return new Error('Shell requires an opening and a nonzero thickness')
        const openings = own(new oc.NCollection_List_TopoDS_Shape())
        for (const faceId of cmd.face_ids) {
          const face = native.faces.get(faceId)
          if (!face) return new Error('Unknown OpenCascade shell face')
          own(openings.Append(face))
        }
        const shell = own(new oc.BRepOffsetAPI_MakeThickSolid())
        shell.MakeThickSolidByJoin(
          native.shape,
          openings,
          -cmd.shell_thickness,
          oc.Precision.Confusion(),
          oc.BRepOffset_Mode.BRepOffset_Skin,
          false,
          false,
          oc.GeomAbs_JoinType.GeomAbs_Intersection
        )
        return shell
      }
      // Edge identity is unordered, but the first side determines where OCCT measures length.
      // Legacy ID-only commands use the same face order returned by get_all_edge_faces.
      const resolve = patternFaceResolver(body)
      const localFace = (id: string) => resolve(id) ?? id
      const selections =
        cmd.type === 'solid3d_cut_edges'
          ? (cmd.edge_ids ?? []).map((edgeId) => ({
              edgeId,
              sides: topology.references.get(edgeId)?.side_faces,
            }))
          : (cmd.edges_references ?? []).map((ref) => {
              const sides = ref.side_faces.map(localFace)
              return {
                edgeId: topology.ids.get(
                  entityReferenceKey({
                    type: 'edge',
                    ...ref,
                    side_faces: sides,
                    end_faces: ref.end_faces?.map(localFace),
                  })!
                ),
                sides,
              }
            })
      const cut = cmd.cut_type
      if (!selections.length) return new Error('Select an edge to cut')
      if (!('fillet' in cut || 'chamfer' in cut))
        return new Error('Unsupported OpenCascade cut')
      if ('fillet' in cut && cut.fillet.second_length != null)
        return new Error('Only constant-radius fillets are supported')
      const size = 'fillet' in cut ? cut.fillet.radius : cut.chamfer.distance
      if (!Number.isFinite(size) || size <= 0)
        return new Error('Edge cut size must be positive')
      const chamfer = 'chamfer' in cut ? cut.chamfer : undefined
      let second = chamfer?.second_distance
      const angle = chamfer?.angle
      if (angle != null) {
        if (second != null)
          return new Error('Specify either secondLength or angle')
        const radians =
          angle.value * (angle.unit === 'degrees' ? Math.PI / 180 : 1)
        if (!(radians > 0 && radians < Math.PI / 2))
          return new Error('Chamfer angle must be between 0 and 90 degrees')
        // Zoo defines angle through the ratio of setbacks, including on non-perpendicular faces.
        second = size * Math.tan(radians)
      }
      if (second != null && (!Number.isFinite(second) || second <= 0))
        return new Error('Second chamfer length must be positive')
      const bevel = chamfer
        ? own(new oc.BRepFilletAPI_MakeChamfer(native.shape))
        : undefined
      const builder =
        bevel ?? own(new oc.BRepFilletAPI_MakeFillet(native.shape))
      for (const [i, { edgeId, sides }] of selections.entries()) {
        const shape = edgeId && native.edges.get(edgeId)
        if (!shape) return new Error('Unknown OpenCascade cut edge')
        const edge = own(oc.TopoDS.Edge(shape))
        if (bevel && second != null) {
          const faceId = sides?.[chamfer?.swap ? 1 : 0]
          const face = faceId && native.faces.get(faceId)
          if (!face)
            return new Error('Missing reference face for OpenCascade chamfer')
          bevel.Add(size, second, edge, own(oc.TopoDS.Face(face)))
        } else builder.Add(size, edge)
        generated.push({
          shape,
          id:
            i === 0 ? id : (cmd.extra_face_ids?.[i - 1] ?? crypto.randomUUID()),
        })
      }
      builder.Build()
      return builder
    }
    const builder = construct()
    if (builder instanceof Error) return builder
    const result = finish(builder)
    if (
      result instanceof Error &&
      cmd.type === 'solid3d_shell_face' &&
      cmd.face_ids.length === 1
    ) {
      const cut = cutInsetPockets(
        oc,
        own,
        body,
        cmd.face_ids[0],
        cmd.shell_thickness
      )
      if (cut) return finish(cut)
    }
    return result
    function finish(builder: BRepBuilderAPI_MakeShape): Body | Error {
      if (!builder.IsDone())
        return new Error(
          'OpenCascade could not complete the requested modification'
        )
      const shape = own(builder.Shape())
      if (shape.IsNull() || !own(new oc.BRepCheck_Analyzer(shape)).IsValid())
        return new Error('Invalid OpenCascade modification')
      const faces: {
        shape: TopoDS_Shape
        info: ExtrusionFaceInfo & { face_id: string }
      }[] = []
      const edges: { shape: TopoDS_Shape; id: string }[] = []
      const successor = (original: TopoDS_Shape) => {
        const modified = own(builder.Modified(original))
        return modified.IsEmpty() ? original : own(modified.First())
      }
      for (const { info } of body.mesh.groups) {
        if (
          cmd.type === 'solid3d_shell_face' &&
          cmd.face_ids.includes(info.face_id)
        )
          continue
        faces.push({ shape: successor(native.faces.get(info.face_id)!), info })
      }
      for (const [id, edge] of native.edges)
        edges.push({ id, shape: successor(edge) })
      const survivingFaceCount = faces.length
      for (const entry of generated) {
        const list = own(builder.Generated(entry.shape))
        if (!list.IsEmpty())
          faces.push({
            shape: own(list.First()),
            info: { cap: 'none', face_id: entry.id },
          })
      }
      const props = solidProperties(oc, own, shape)
      const volume = Math.abs(props.Mass())
      // An impossible shell can return the original shape. Inside and outside
      // fillets can balance in volume, so also check for new cut faces.
      if (
        !Number.isFinite(volume) ||
        volume <= 0 ||
        (faces.length === survivingFaceCount &&
          body.volume != null &&
          Math.abs(volume - body.volume) <= Number.EPSILON * body.volume * 16)
      )
        return new Error(
          'OpenCascade could not change the solid with these parameters'
        )
      const mesh = tessellate(oc, shape, edges, faces, true)
      if (mesh instanceof Error) return mesh
      return { ...body, mesh, volume, surface: false, adjacency: [] }
    }
  })
}

// Removing faces opens the solid. Keep the surviving native faces together
// under one surface ID, even if the deletion separates them into sheets.
export function deleteFaces(
  oc: OpenCascadeInstance,
  body: Body,
  ids: string[]
): Body | Error {
  const { native, groups } = body.mesh
  const removed = new Set(ids)
  if (!removed.size || ids.some((id) => !native.faces.has(id)))
    return new Error('Expected faces belonging to the selected body')
  const faces = groups
    .filter(({ info }) => !removed.has(info.face_id))
    .map(({ info }) => ({ shape: native.faces.get(info.face_id)!, info }))
  if (!faces.length) return new Error('Cannot remove every face of a body')
  return withHandles((own) => {
    const surface = own(new oc.TopoDS_Compound())
    const builder = own(new oc.TopoDS_Builder())
    builder.MakeCompound(surface)
    for (const { shape } of faces) builder.Add(surface, shape)
    const edges = [...native.edges].map(([id, shape]) => ({ id, shape }))
    const mesh = tessellate(oc, surface, edges, faces)
    return mesh instanceof Error
      ? mesh
      : { ...body, mesh, volume: undefined, surface: true, adjacency: [] }
  })
}
