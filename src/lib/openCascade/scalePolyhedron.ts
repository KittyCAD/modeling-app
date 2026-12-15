import type { OpenCascadeInstance, TopoDS_Shape } from 'replicad-opencascadejs'
import { type Matrix4, Vector3 } from 'three'
import type { Body, OwnHandle } from '@src/lib/openCascade/geometry'

// gp_Trsf only represents similarities. For a polyhedron an arbitrary affine
// map is exact on the shared vertices and straight edges, without triangulation.
export function scalePolyhedron(
  oc: OpenCascadeInstance,
  own: OwnHandle,
  body: Body,
  matrix: Matrix4
) {
  const { mesh } = body
  const { brep } = mesh.topology
  if (
    mesh.groups.some((g) => g.surface?.type !== 'plane') ||
    brep.curves3D.some((c) => c.type !== 'line')
  )
    return new Error(
      'Nonuniform scaling is unsupported for this combination of faces and edges'
    )
  const vertices = brep.vertices.map(([x, y, z]) => {
    const p = new Vector3(x, -z, y).multiplyScalar(1000).applyMatrix4(matrix)
    return own(
      own(
        new oc.BRepBuilderAPI_MakeVertex(own(new oc.gp_Pnt(p.x, p.y, p.z)))
      ).Vertex()
    )
  })
  const history = new Map<TopoDS_Shape, TopoDS_Shape>()
  const edges = []
  for (const edge of brep.edges) {
    if (edge.closed) return new Error('Expected a straight edge')
    const make = own(
      new oc.BRepBuilderAPI_MakeEdge(vertices[edge.start], vertices[edge.end])
    )
    if (!make.IsDone()) return new Error('Scale collapsed an edge')
    const next = own(make.Edge())
    history.set(mesh.native.edges.get(edge.extras.KITTYCAD.uuid)!, next)
    edges.push(next)
  }
  const shell = own(new oc.TopoDS_Shell())
  const builder = own(new oc.TopoDS_Builder())
  builder.MakeShell(shell)
  for (const group of mesh.groups) {
    const original = mesh.native.faces.get(group.info.face_id)!
    const outer = own(oc.BRepTools.OuterWire(own(oc.TopoDS.Face(original))))
    const first = own(
      new oc.TopExp_Explorer(outer, oc.TopAbs_ShapeEnum.TopAbs_EDGE)
    )
    if (!first.More()) return new Error('Missing outer boundary')
    const outerEdge = own(first.Current())
    const wires = []
    for (const [i] of group.loops) {
      const wire = own(new oc.BRepBuilderAPI_MakeWire())
      let isOuter = false
      for (const [index, sign] of brep.loops[i].edges) {
        const edge = edges[index]
        isOuter ||= outerEdge.IsSame(
          mesh.native.edges.get(brep.edges[index].extras.KITTYCAD.uuid)!
        )
        wire.Add(sign === 1 ? edge : own(oc.TopoDS.Edge(own(edge.Reversed()))))
        if (!wire.IsDone()) return new Error('Disconnected scaled boundary')
      }
      if (isOuter) wires.unshift(own(wire.Wire()))
      else wires.push(own(wire.Wire()))
    }
    if (!wires.length) return new Error('Missing scaled boundary')
    const make = own(new oc.BRepBuilderAPI_MakeFace(wires[0], true))
    for (const hole of wires.slice(1)) make.Add(hole)
    if (!make.IsDone()) return new Error('Invalid scaled face')
    const face = own(make.Face())
    builder.Add(shell, face)
    history.set(original, face)
  }
  const solid = body.surface
    ? undefined
    : own(own(new oc.BRepBuilderAPI_MakeSolid(shell)).Solid())
  if (solid && !oc.BRepLib.OrientClosedSolid(solid))
    return new Error('Could not orient scaled solid')
  const shape = solid ?? shell
  if (!own(new oc.BRepCheck_Analyzer(shape)).IsValid())
    return new Error('Invalid scaled shape')
  return { shape, moved: (s: TopoDS_Shape) => history.get(s)! }
}
