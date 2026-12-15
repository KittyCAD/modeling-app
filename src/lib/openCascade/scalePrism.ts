import type {
  OpenCascadeInstance,
  TopoDS_Shape,
  BRepPrimAPI_MakePrism,
} from 'replicad-opencascadejs'
import { type Matrix4, Vector3 } from 'three'
import type { Body, OwnHandle } from '@src/lib/openCascade/geometry'
import { mappedRim } from '@src/lib/openCascade/scaleRevolution'

type RimPair = Pick<
  Body['adjacency'][number],
  'original_info' | 'opposite_info'
>

export function scalePrism(
  oc: OpenCascadeInstance,
  own: OwnHandle,
  body: Body,
  matrix: Matrix4
) {
  if (body.surface || body.mesh.groups.some((g) => g.info.supportId)) return
  if (!body.mesh.topology.brep.edges.every((e) => e.closed))
    return scaleArcPrism(oc, own, body, matrix)
  const pairs = body.adjacency.length
    ? body.adjacency
    : cylinderPairs(oc, own, body)
  if (pairs?.length) return scaleRoundExtrusion(oc, own, body, matrix, pairs)
}

// A trimmed ellipse needs the same parameter direction as the original
// arc. Shared end vertices also give the sweep its pickable side edges.
function scaleArcPrism(
  oc: OpenCascadeInstance,
  own: OwnHandle,
  body: Body,
  matrix: Matrix4
) {
  const {
    native,
    groups,
    topology: { brep },
  } = body.mesh
  const bottom = groups.find((g) => g.info.cap === 'bottom')
  const top = groups.find((g) => g.info.cap === 'top')
  if (
    !bottom ||
    !top ||
    bottom.loops.length !== 1 ||
    !body.adjacency.length ||
    brep.curves3D.every((c) => c.type === 'line')
  )
    return
  const uses = brep.loops[bottom.loops[0][0]].edges
  if (uses.length !== body.adjacency.length) return
  const points = brep.vertices.map(([x, y, z]) =>
    new Vector3(x, -z, y).multiplyScalar(1000).applyMatrix4(matrix)
  )
  const vertices = points.map((p) =>
    own(
      own(
        new oc.BRepBuilderAPI_MakeVertex(own(new oc.gp_Pnt(p.x, p.y, p.z)))
      ).Vertex()
    )
  )
  const base = new Set<number>()
  const wire = own(new oc.BRepBuilderAPI_MakeWire())
  const history = new Map<TopoDS_Shape, TopoDS_Shape>()
  for (const [index, sign] of uses) {
    const edge = brep.edges[index]
    if (edge.closed) return
    const id = edge.extras.KITTYCAD.uuid
    const a = vertices[edge.start],
      b = vertices[edge.end]
    base.add(edge.start)
    base.add(edge.end)
    const rim = mappedRim(oc, own, native.edges.get(id)!, matrix)
    if (!rim && brep.curves3D[edge.curve[0]].type !== 'line') return
    const make = () => {
      if (!rim) return own(new oc.BRepBuilderAPI_MakeEdge(a, b))
      const { axis, major, minor } = principalAxes(oc, own, rim)
      return Math.abs(major - minor) < 1e-12 * major
        ? own(
            new oc.BRepBuilderAPI_MakeEdge(
              own(new oc.gp_Circ(axis, major)),
              a,
              b
            )
          )
        : own(
            new oc.BRepBuilderAPI_MakeEdge(
              own(new oc.gp_Elips(axis, major, minor)),
              a,
              b
            )
          )
    }
    const maker = make()
    if (!maker.IsDone()) return new Error('Could not scale a profile arc')
    const next = own(maker.Edge())
    history.set(native.edges.get(id)!, next)
    wire.Add(sign === 1 ? next : own(oc.TopoDS.Edge(own(next.Reversed()))))
    if (!wire.IsDone()) return new Error('Disconnected scaled profile')
  }
  const rails = []
  for (const edge of brep.edges) {
    if (edge.closed) return
    if (base.has(edge.start) === base.has(edge.end)) continue
    const [start, end] = base.has(edge.start)
      ? [edge.start, edge.end]
      : [edge.end, edge.start]
    rails.push({
      start,
      delta: points[end].clone().sub(points[start]),
      source: native.edges.get(edge.extras.KITTYCAD.uuid)!,
    })
  }
  if (!rails.length) return
  const { delta } = rails[0]
  if (
    rails.some(
      (rail) => rail.delta.distanceTo(delta) > oc.Precision.Confusion()
    )
  )
    return
  const face = own(new oc.BRepBuilderAPI_MakeFace(own(wire.Wire()), true))
  if (!face.IsDone()) return new Error('Invalid scaled arc profile')
  const prism = own(
    new oc.BRepPrimAPI_MakePrism(
      own(face.Face()),
      own(new oc.gp_Vec(delta.x, delta.y, delta.z))
    )
  )
  if (!prism.IsDone()) return new Error('Could not sweep scaled arc profile')
  for (const { start, source } of rails) {
    const generated = own(prism.Generated(vertices[start]))
    if (generated.IsEmpty()) return new Error('Missing scaled side edge')
    history.set(source, own(generated.First()))
  }
  return prismHistory(own, body, prism, history)
}

function principalAxes(
  oc: OpenCascadeInstance,
  own: OwnHandle,
  rim: NonNullable<ReturnType<typeof mappedRim>>,
  delta?: Vector3
) {
  const dir = (v: Vector3) => own(new oc.gp_Dir(v.x, v.y, v.z))
  const { center, u, v } = rim
  // Diagonalize the Gram matrix of the mapped radius vectors. The
  // eigenvectors give the parameters of the longest and shortest radii.
  const theta = Math.atan2(2 * u.dot(v), u.lengthSq() - v.lengthSq()) / 2
  const major = u
    .clone()
    .multiplyScalar(Math.cos(theta))
    .addScaledVector(v, Math.sin(theta))
  const minor = v
    .clone()
    .multiplyScalar(Math.cos(theta))
    .addScaledVector(u, -Math.sin(theta))
  const normal = new Vector3().crossVectors(major, minor)
  if (delta && normal.dot(delta) < 0) normal.negate()
  const axis = own(
    new oc.gp_Ax2(
      own(new oc.gp_Pnt(center.x, center.y, center.z)),
      dir(normal),
      dir(major)
    )
  )
  const a = major.length(),
    b = minor.length()
  return { axis, major: a, minor: b }
}

// Affine images of circular and elliptical prisms are still prisms, even
// when the sweep direction is no longer perpendicular to the end faces.
function scaleRoundExtrusion(
  oc: OpenCascadeInstance,
  own: OwnHandle,
  body: Body,
  matrix: Matrix4,
  pairs: RimPair[]
) {
  const { native, groups } = body.mesh
  const bottom = groups.find((g) => g.info.cap === 'bottom')
  const top = groups.find((g) => g.info.cap === 'top')
  if (!bottom || !top) return new Error('Expected circular extrusion caps')
  const history = new Map<TopoDS_Shape, TopoDS_Shape>()
  const rims = []
  for (const { original_info, opposite_info } of pairs) {
    if (!original_info || !opposite_info)
      return new Error('Missing extrusion rim')
    const old = native.edges.get(original_info.edge_id)!
    const start = mappedRim(oc, own, old, matrix)
    const end = mappedRim(
      oc,
      own,
      native.edges.get(opposite_info.edge_id)!,
      matrix
    )
    if (!start || !end) return new Error('Expected circular or elliptical rims')
    const delta = end.center.sub(start.center)
    const { axis, major: a, minor: b } = principalAxes(oc, own, start, delta)
    const maker =
      Math.abs(a - b) < 1e-12 * a
        ? own(new oc.BRepBuilderAPI_MakeEdge(own(new oc.gp_Circ(axis, a))))
        : own(new oc.BRepBuilderAPI_MakeEdge(own(new oc.gp_Elips(axis, a, b))))
    if (!maker.IsDone()) return new Error('Could not scale extrusion rim')
    const edge = own(maker.Edge())
    history.set(old, edge)
    rims.push({
      wire: own(own(new oc.BRepBuilderAPI_MakeWire(edge)).Wire()),
      area: a * b,
      delta,
    })
  }
  // The outer ellipse encloses every bore and therefore has greatest area.
  rims.sort((a, b) => b.area - a.area)
  const [{ wire, delta }, ...holes] = rims
  const face = own(new oc.BRepBuilderAPI_MakeFace(wire, true))
  for (const hole of holes)
    face.Add(own(oc.TopoDS.Wire(own(hole.wire.Reversed()))))
  if (!face.IsDone()) return new Error('Could not build scaled extrusion cap')
  const prism = own(
    new oc.BRepPrimAPI_MakePrism(
      own(face.Face()),
      own(new oc.gp_Vec(delta.x, delta.y, delta.z))
    )
  )
  if (!prism.IsDone()) return new Error('Could not scale circular extrusion')
  return prismHistory(own, body, prism, history, pairs)
}

function prismHistory(
  own: OwnHandle,
  body: Body,
  prism: BRepPrimAPI_MakePrism,
  history: Map<TopoDS_Shape, TopoDS_Shape>,
  pairs: RimPair[] = body.adjacency
) {
  const { native, groups } = body.mesh
  const bottom = groups.find((g) => g.info.cap === 'bottom')!
  const top = groups.find((g) => g.info.cap === 'top')!
  history.set(native.faces.get(bottom.info.face_id)!, own(prism.FirstShape()))
  history.set(native.faces.get(top.info.face_id)!, own(prism.LastShape()))
  for (const { original_info: start, opposite_info: finish } of pairs) {
    if (!start || !finish) return new Error('Missing prism edge')
    const old = native.edges.get(start.edge_id)!
    const edge = history.get(old)
    if (!edge) return new Error('Missing scaled profile edge')
    history.set(old, own(prism.FirstShape(edge)))
    history.set(native.edges.get(finish.edge_id)!, own(prism.LastShape(edge)))
    const wall = own(prism.Generated(edge))
    if (wall.IsEmpty()) return new Error('Missing scaled prism wall')
    history.set(native.faces.get(start.faces[0])!, own(wall.First()))
  }
  if (history.size !== native.edges.size + native.faces.size)
    return new Error('Incomplete scaled prism history')
  return {
    shape: own(prism.Shape()),
    moved: (s: TopoDS_Shape) => history.get(s)!,
  }
}

// Boolean cuts drop the extrusion's adjacency records. Each surviving
// cylinder must connect exactly one circular edge on each planar cap.
function cylinderPairs(oc: OpenCascadeInstance, own: OwnHandle, body: Body) {
  const {
    native,
    groups,
    topology: { brep },
  } = body.mesh
  if (
    !brep.edges.length ||
    !brep.edges.every(
      (e) => e.closed && brep.curves3D[e.curve[0]].type === 'circle'
    )
  )
    return
  const bottom = groups.find((g) => g.info.cap === 'bottom')
  const top = groups.find((g) => g.info.cap === 'top')
  if (!bottom || !top) return
  const pairs: RimPair[] = []
  for (const group of groups) {
    const id = group.info.face_id
    const surface = own(
      new oc.BRepAdaptor_Surface(own(oc.TopoDS.Face(native.faces.get(id)!)))
    )
    if (group === bottom || group === top) {
      if (surface.GetType() !== oc.GeomAbs_SurfaceType.GeomAbs_Plane) return
      continue
    }
    if (surface.GetType() !== oc.GeomAbs_SurfaceType.GeomAbs_Cylinder) return
    const edges = group.loops.flatMap(([i]) =>
      brep.loops[i].edges.map(([j]) => j)
    )
    if (edges.length !== 2) return
    const [original_info, opposite_info] = [bottom, top].map((cap) => {
      const indices = edges.filter((j) =>
        cap.loops.some(([i]) => brep.loops[i].edges.some(([k]) => k === j))
      )
      if (indices.length !== 1) return
      return {
        edge_id: brep.edges[indices[0]].extras.KITTYCAD.uuid,
        faces: [id, cap.info.face_id],
      }
    })
    if (!original_info || !opposite_info) return
    pairs.push({ original_info, opposite_info })
  }
  return pairs
}
