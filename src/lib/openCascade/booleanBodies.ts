import { entityReferenceKey } from '@src/lib/kcl/scene/entityReference'
import type { ModelingCmd } from '@kittycad/lib'
import type { OpenCascadeInstance, TopoDS_Shape } from 'replicad-opencascadejs'
import {
  type Body,
  tessellate,
  withHandles,
} from '@src/lib/openCascade/geometry'

type BooleanCommand = Extract<
  ModelingCmd,
  { type: 'boolean_union' | 'boolean_subtract' | 'boolean_intersection' }
>

/** KCL consumes the inputs only once every resulting solid has a usable mesh and picking topology. */
export function booleanBodies(
  oc: OpenCascadeInstance,
  bodies: Map<string, Body>,
  id: string,
  cmd: BooleanCommand
) {
  const subtract = cmd.type === 'boolean_subtract'
  const targets = subtract ? cmd.target_ids : cmd.solid_ids.slice(0, 1)
  const tools = subtract ? cmd.tool_ids : cmd.solid_ids.slice(1)
  // Cut swept grooves before opening a bore. Otherwise OCCT can split
  // the bore at each turn yet leave the intervening material in place.
  const ordered = subtract
    ? [...tools].sort(
        (a, b) =>
          Number(!!bodies.get(b)?.helical) - Number(!!bodies.get(a)?.helical)
      )
    : tools
  const inputs = new Map<string, Body>()
  for (const key of [...targets, ...tools]) {
    const body = bodies.get(key)
    if (!body || body.surface)
      return new Error('Boolean operations require existing OpenCascade solids')
    inputs.set(key, body)
  }
  if (!targets.length || !tools.length)
    return new Error('Missing OpenCascade boolean operands')
  const results = new Map<string, Body>()
  const used = new Set<string>()
  let intersects = false
  let committed = false
  try {
    for (const target of targets) {
      const error = withHandles((own) => {
        let shape = inputs.get(target)!.mesh.native.shape
        const source = inputs.get(target)!
        let faces = source.mesh.groups.map(({ info }) => ({
          shape: source.mesh.native.faces.get(info.face_id)!,
          info,
        }))
        let edges = [...source.mesh.native.edges].map(([id, shape]) => ({
          id,
          shape,
        }))
        let volume = source.volume!
        for (const key of ordered) {
          const tool = inputs.get(key)!
          const builder = own(
            cmd.type === 'boolean_union'
              ? new oc.BRepAlgoAPI_Fuse()
              : subtract
                ? new oc.BRepAlgoAPI_Cut()
                : new oc.BRepAlgoAPI_Common()
          )
          const args = own(new oc.NCollection_List_TopoDS_Shape())
          const cutters = own(new oc.NCollection_List_TopoDS_Shape())
          own(args.Append(shape))
          own(cutters.Append(tool.mesh.native.shape))
          builder.SetArguments(args)
          builder.SetTools(cutters)
          builder.SetNonDestructive(true)
          builder.SetFuzzyValue(cmd.tolerance)
          builder.Build()
          if (!builder.IsDone())
            return new Error('OpenCascade boolean operation failed')
          shape = own(builder.Shape())
          const props = own(new oc.GProp_GProps())
          oc.BRepGProp.VolumeProperties(shape, props, true, false, false)
          const next = Math.abs(props.Mass())
          const overlap =
            cmd.type === 'boolean_union'
              ? volume + tool.volume! - next
              : subtract
                ? volume - next
                : next
          intersects ||=
            overlap > Number.EPSILON * Math.max(volume, tool.volume!) * 32
          volume = next
          for (const { info } of tool.mesh.groups)
            faces.push({
              shape: tool.mesh.native.faces.get(info.face_id)!,
              info,
            })
          for (const [id, shape] of tool.mesh.native.edges)
            edges.push({ id, shape })
          // One fragment inherits the original ID. Other fragments get independent IDs during tessellation.
          const successor = <T extends { shape: TopoDS_Shape }>(entry: T) => {
            const changed = own(builder.Modified(entry.shape))
            if (!changed.IsEmpty())
              return [{ ...entry, shape: own(changed.First()) }]
            return builder.IsDeleted(entry.shape) ? [] : [entry]
          }
          faces = faces.flatMap(successor)
          edges = edges.flatMap(successor)
          if (!volume) break
        }
        const solids = own(
          new oc.TopExp_Explorer(shape, oc.TopAbs_ShapeEnum.TopAbs_SOLID)
        )
        for (; solids.More(); solids.Next()) {
          const part = own(solids.Current())
          if (!own(new oc.BRepCheck_Analyzer(part)).IsValid())
            return new Error('Invalid OpenCascade boolean solid')
          const props = own(new oc.GProp_GProps())
          oc.BRepGProp.VolumeProperties(part, props, true, false, false)
          const mesh = tessellate(
            oc,
            part,
            edges.filter((e) => !used.has(e.id)),
            faces.filter((f) => !used.has(f.info.face_id)),
            true
          )
          if (mesh instanceof Error) return mesh
          const key = results.size ? crypto.randomUUID() : id
          results.set(key, {
            material: source.material,
            frame: source.frame,
            mesh,
            volume: Math.abs(props.Mass()),
            surface: false,
            adjacency: [],
          })
          for (const face of mesh.native.faces.keys()) used.add(face)
          for (const edge of mesh.native.edges.keys()) used.add(edge)
        }
      })
      if (error) return error
    }
    for (const [key, body] of inputs) {
      bodies.delete(key)
      body.mesh.native.dispose()
    }
    for (const [key, body] of results) bodies.set(key, body)
    committed = true
    return {
      any_intersections: intersects,
      extra_solid_ids: [...results.keys()].slice(targets.length > 1 ? 0 : 1),
    }
  } finally {
    if (!committed)
      for (const body of results.values()) body.mesh.native.dispose()
  }
}

// A face feature edits the parent in place. Its base cap disappears in the
// boolean, so KCL's START and base edges must refer to the surviving support.
export function mergeFaceExtrusion(
  oc: OpenCascadeInstance,
  bodies: Map<string, Body>,
  support: { bodyId: string; faceId: string },
  toolId: string,
  tool: Body,
  distance: number
) {
  const { bodyId, faceId } = support
  const bottom = tool.mesh.groups.find((g) => g.info.cap === 'bottom')?.info
    .face_id
  for (const g of tool.mesh.groups) g.info.supportId = faceId
  bodies.set(toolId, tool)
  try {
    const tolerance = oc.Precision.Confusion()
    const merged = booleanBodies(
      oc,
      bodies,
      bodyId,
      distance > 0
        ? { type: 'boolean_union', solid_ids: [bodyId, toolId], tolerance }
        : {
            type: 'boolean_subtract',
            target_ids: [bodyId],
            tool_ids: [toolId],
            tolerance,
          }
    )
    if (merged instanceof Error) return merged
    const parent = bodies.get(bodyId)
    if (!parent) return
    const remap = (entry: Body['adjacency'][number]['original_info']) => {
      if (!entry) return
      const faces = entry.faces.map((id) => (id === bottom ? faceId : id))
      const edge_id = parent.mesh.topology.ids.get(
        entityReferenceKey({ type: 'edge', side_faces: faces })!
      )
      return edge_id ? { edge_id, faces } : undefined
    }
    parent.adjacency = tool.adjacency.map((a) => ({
      original_info: remap(a.original_info),
      opposite_info: remap(a.opposite_info),
      adjacent_info: remap(a.adjacent_info),
      previous_adjacent_info: remap(a.previous_adjacent_info),
    }))
  } finally {
    if (bodies.get(toolId) === tool) {
      bodies.delete(toolId)
      tool.mesh.native.dispose()
    }
  }
}
