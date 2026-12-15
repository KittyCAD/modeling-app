import type { ModelingCmd, ExtrusionFaceInfo } from '@kittycad/lib'
import type { OpenCascadeInstance, TopoDS_Shape } from 'replicad-opencascadejs'
import { entityReferenceKey } from '@src/lib/kcl/scene/entityReference'
import {
  type buildBody,
  withHandles,
  tessellate,
} from '@src/lib/openCascade/geometry'

type Body = Exclude<ReturnType<typeof buildBody>, Error>
type Modification = Extract<
  ModelingCmd,
  {
    type:
      | 'solid3d_cut_edges'
      | 'solid3d_cut_edge_references'
      | 'solid3d_shell_face'
  }
>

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
      const ids =
        cmd.type === 'solid3d_cut_edges'
          ? (cmd.edge_ids ?? [])
          : (cmd.edges_references ?? []).map((ref) =>
              topology.ids.get(entityReferenceKey({ type: 'edge', ...ref })!)
            )
      const cut = cmd.cut_type
      if (!ids.length) return new Error('Select an edge to cut')
      if (!('fillet' in cut || 'chamfer' in cut))
        return new Error('Unsupported OpenCascade cut')
      if (
        'fillet' in cut
          ? cut.fillet.second_length != null
          : cut.chamfer.second_distance != null || cut.chamfer.angle != null
      )
        return new Error(
          'Only constant-radius fillets and equal-distance chamfers are supported'
        )
      const size = 'fillet' in cut ? cut.fillet.radius : cut.chamfer.distance
      if (!(size > 0)) return new Error('Edge cut size must be positive')
      const builder =
        'fillet' in cut
          ? own(new oc.BRepFilletAPI_MakeFillet(native.shape))
          : own(new oc.BRepFilletAPI_MakeChamfer(native.shape))
      for (const [i, edgeId] of ids.entries()) {
        const shape = edgeId && native.edges.get(edgeId)
        if (!shape) return new Error('Unknown OpenCascade cut edge')
        builder.Add(size, own(oc.TopoDS.Edge(shape)))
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
    for (const entry of generated) {
      const list = own(builder.Generated(entry.shape))
      if (!list.IsEmpty())
        faces.push({
          shape: own(list.First()),
          info: { cap: 'none', face_id: entry.id },
        })
    }
    const props = own(new oc.GProp_GProps())
    oc.BRepGProp.VolumeProperties(shape, props, true, false, false)
    const volume = Math.abs(props.Mass())
    // OCCT can report success yet return the input unchanged for an impossible offset.
    if (
      !Number.isFinite(volume) ||
      volume <= 0 ||
      (body.volume != null &&
        Math.abs(volume - body.volume) <= Number.EPSILON * body.volume * 16)
    )
      return new Error(
        'OpenCascade could not change the solid with these parameters'
      )
    const mesh = tessellate(oc, shape, edges, faces, true)
    if (mesh instanceof Error) return mesh
    return { mesh, volume, surface: false, adjacency: [] }
  })
}
