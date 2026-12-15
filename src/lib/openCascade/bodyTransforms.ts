import { similarity } from '@src/lib/openCascade/similarity'
import { scalePolyhedron } from '@src/lib/openCascade/scalePolyhedron'
import type {
  ComponentTransform,
  FaceEdgeInfo,
  ModelingCmd,
  OriginType,
  Point3d,
  Transform,
} from '@kittycad/lib'
import type {
  OpenCascadeInstance,
  TopoDS_Shape,
  gp_Trsf,
} from 'replicad-opencascadejs'
import { Euler, Matrix4, Vector3 } from 'three'
import {
  type Body,
  type OwnHandle,
  type Section,
  tessellate,
  withHandles,
} from '@src/lib/openCascade/geometry'

export type CopyCommand = Extract<
  ModelingCmd,
  {
    type:
      | 'entity_clone'
      | 'entity_linear_pattern_transform'
      | 'entity_linear_pattern'
      | 'entity_circular_pattern'
  }
>
const degrees = Math.PI / 180
const vector = ({ x, y, z }: Point3d) => new Vector3(x, y, z)
const translation = (p: Point3d) => new Matrix4().makeTranslation(p.x, p.y, p.z)
function around(matrix: Matrix4, center: Point3d) {
  return translation(center)
    .multiply(matrix)
    .multiply(translation(vector(center).negate()))
}
function rotation(axis: Point3d, angle: number) {
  const unit = vector(axis).normalize()
  return unit.lengthSq()
    ? new Matrix4().makeRotationAxis(unit, angle)
    : new Matrix4()
}

// Local operations act in the object's accumulated frame. Global ones act
// directly on the current world-space B-rep.
export function objectTransform(
  frame: Matrix4,
  components: ComponentTransform[]
) {
  const next = frame.clone()
  function apply(matrix: Matrix4, origin?: OriginType) {
    if (origin?.type === 'custom')
      next.premultiply(around(matrix, origin.origin))
    else if (origin?.type === 'global') next.premultiply(matrix)
    else next.multiply(matrix)
  }
  for (const {
    translate,
    rotate_rpy: rpy,
    rotate_angle_axis: axis,
    scale,
  } of components) {
    if (translate?.set || rpy?.set || axis?.set || scale?.set)
      return new Error('Absolute transform components are unsupported')
    if (translate) apply(translation(translate.property), translate.origin)
    if (rpy) {
      const { x, y, z } = rpy.property
      apply(
        new Matrix4().makeRotationFromEuler(
          new Euler(x * degrees, y * degrees, z * degrees, 'ZYX')
        ),
        rpy.origin
      )
    }
    if (axis)
      apply(rotation(axis.property, axis.property.w * degrees), axis.origin)
    if (scale)
      apply(
        new Matrix4().makeScale(
          scale.property.x,
          scale.property.y,
          scale.property.z
        ),
        scale.origin
      )
  }
  return next.multiply(frame.clone().invert())
}

function patternTransform(steps: Transform[], center: Vector3) {
  const result = new Matrix4()
  for (const { scale, rotation: r, translate } of steps) {
    if (scale)
      result.premultiply(
        around(new Matrix4().makeScale(scale.x, scale.y, scale.z), center)
      )
    if (r && r.angle.value) {
      const pivot =
        r.origin.type === 'custom'
          ? r.origin.origin
          : r.origin.type === 'global'
            ? new Vector3()
            : center
      result.premultiply(
        around(
          rotation(
            r.axis,
            r.angle.value * (r.angle.unit === 'degrees' ? degrees : 1)
          ),
          pivot
        )
      )
    }
    if (translate) result.premultiply(translation(translate))
  }
  return result
}

export function placements(cmd: CopyCommand, center: Vector3) {
  if (cmd.type === 'entity_clone') return [new Matrix4()]
  if (cmd.type === 'entity_linear_pattern') {
    const step = vector(cmd.axis).normalize().multiplyScalar(cmd.spacing)
    return Array.from({ length: cmd.num_repetitions }, (_, i) =>
      translation(step.clone().multiplyScalar(i + 1))
    )
  }
  if (cmd.type === 'entity_linear_pattern_transform') {
    const groups = cmd.transforms?.length
      ? cmd.transforms
      : (cmd.transform ?? []).map((step) => [step])
    return groups
      .filter((steps) => steps.some((step) => step.replicate !== false))
      .map((steps) =>
        patternTransform(
          steps.filter((step) => step.replicate !== false),
          center
        )
      )
  }
  const full = Math.abs(Math.abs(cmd.arc_degrees) - 360) < 1e-8
  const step =
    (cmd.arc_degrees * degrees) / (cmd.num_repetitions + (full ? 1 : 0))
  return Array.from({ length: cmd.num_repetitions }, (_, i) => {
    const orbit = around(rotation(cmd.axis, step * (i + 1)), cmd.center)
    return cmd.rotate_duplicates
      ? orbit
      : translation(center.clone().applyMatrix4(orbit).sub(center))
  })
}

export function boundsCenter(oc: OpenCascadeInstance, shape: TopoDS_Shape) {
  return withHandles((own) => {
    const box = own(new oc.Bnd_Box())
    oc.BRepBndLib.AddOptimal(shape, box, false, false)
    const min = own(box.CornerMin()),
      max = own(box.CornerMax())
    return new Vector3(
      min.X() + max.X(),
      min.Y() + max.Y(),
      min.Z() + max.Z()
    ).multiplyScalar(0.5)
  })
}

export function childIds(body: Body) {
  const { faces, edges } = body.mesh.native
  return [
    ...new Set([
      ...faces.keys(),
      ...edges.keys(),
      ...body.mesh.groups.flatMap((g) =>
        g.info.curve_id ? [g.info.curve_id] : []
      ),
    ]),
  ]
}

function moveShape(
  oc: OpenCascadeInstance,
  own: OwnHandle,
  source: TopoDS_Shape,
  trsf: gp_Trsf
) {
  const builder = own(new oc.BRepBuilderAPI_Transform(source, trsf, true))
  if (!builder.IsDone())
    return new Error('Could not transform OpenCascade shape')
  return {
    shape: own(builder.Shape()),
    moved: (s: TopoDS_Shape) => own(builder.ModifiedShape(s)),
  }
}

export function transformRegion(
  oc: OpenCascadeInstance,
  retain: OwnHandle,
  section: Section,
  components: ComponentTransform[] | Matrix4
) {
  if (!('region' in section)) return new Error('Expected a closed region')
  const frame = section.frame ?? new Matrix4()
  const matrix =
    components instanceof Matrix4
      ? components
      : objectTransform(frame, components)
  if (matrix instanceof Error) return matrix
  return withHandles((own) => {
    const trsf = similarity(oc, own, matrix)
    if (!trsf || trsf instanceof Error)
      return new Error('Invalid or nonuniform region transform')
    const { region, plane } = section
    const moved = moveShape(oc, own, region.face, trsf)
    if (moved instanceof Error) return moved
    const loops = region.loops.map((loop) => ({
      wire: retain(oc.TopoDS.Wire(moved.moved(loop.wire))),
      edges: loop.edges.map((e) => ({
        ...e,
        edge: retain(oc.TopoDS.Edge(moved.moved(e.edge))),
      })),
    }))
    return {
      ...section,
      frame: matrix.clone().multiply(frame),
      plane: {
        ...plane,
        origin: vector(plane.origin).applyMatrix4(matrix),
        x_axis: vector(plane.x_axis).transformDirection(matrix),
        y_axis: vector(plane.y_axis).transformDirection(matrix),
      },
      region: { ...region, face: retain(oc.TopoDS.Face(moved.shape)), loops },
    }
  })
}

// An axial stretch changes the depth independently from the radius.
// Transform the circular base in its own plane and sweep it to the new end.
function scaleRoundExtrusion(
  oc: OpenCascadeInstance,
  own: OwnHandle,
  body: Body,
  matrix: Matrix4
) {
  const { native, groups, topology } = body.mesh
  const bottom = groups.find((g) => g.info.cap === 'bottom')
  const top = groups.find((g) => g.info.cap === 'top')
  if (!bottom || !top || !body.adjacency.length)
    return new Error('Expected circular extrusion caps')
  const ends = body.adjacency[0]
  const center = (uuid?: string) => {
    const edge = topology.brep.edges.find(
      (e) => e.extras.KITTYCAD.uuid === uuid
    )
    const curve = edge && topology.brep.curves3D[edge.curve[0]]
    if (curve?.type !== 'circle' || !curve.circle.origin) return
    const [x, y, z] = curve.circle.origin
    return new Vector3(x, -z, y).multiplyScalar(1000)
  }
  const base = center(ends.original_info?.edge_id),
    end = center(ends.opposite_info?.edge_id)
  if (!base || !end) return new Error('Missing circular rims')
  const normal = end.clone().sub(base).normalize()
  const x = new Vector3(
    Math.abs(normal.x) < 0.9 ? 1 : 0,
    Math.abs(normal.x) < 0.9 ? 0 : 1,
    0
  )
    .cross(normal)
    .normalize()
  const y = new Vector3().crossVectors(normal, x)
  const frame = new Matrix4().makeBasis(x, y, normal).setPosition(base)
  const mapped = matrix.clone().multiply(frame)
  const u = new Vector3().setFromMatrixColumn(mapped, 0),
    v = new Vector3().setFromMatrixColumn(mapped, 1)
  const w = new Vector3()
    .crossVectors(u, v)
    .normalize()
    .multiplyScalar(u.length())
  const planeMap = mapped
    .makeBasis(u, v, w)
    .setPosition(base.clone().applyMatrix4(matrix))
    .multiply(frame.invert())
  const trsf = similarity(oc, own, planeMap)
  if (!trsf || trsf instanceof Error)
    return new Error(
      'Nonuniform scale would turn a circular rim into an ellipse'
    )
  const source = moveShape(
    oc,
    own,
    native.faces.get(bottom.info.face_id)!,
    trsf
  )
  if (source instanceof Error) return source
  const delta = end.applyMatrix4(matrix).sub(base.applyMatrix4(matrix))
  const prism = own(
    new oc.BRepPrimAPI_MakePrism(
      source.shape,
      own(new oc.gp_Vec(delta.x, delta.y, delta.z))
    )
  )
  if (!prism.IsDone()) return new Error('Could not scale circular extrusion')
  const history = new Map<TopoDS_Shape, TopoDS_Shape>()
  history.set(native.faces.get(bottom.info.face_id)!, own(prism.FirstShape()))
  history.set(native.faces.get(top.info.face_id)!, own(prism.LastShape()))
  for (const {
    original_info: start,
    opposite_info: finish,
  } of body.adjacency) {
    if (!start || !finish) return new Error('Missing circular extrusion edge')
    const old = native.edges.get(start.edge_id)!
    const edge = source.moved(old)
    history.set(old, own(prism.FirstShape(edge)))
    history.set(native.edges.get(finish.edge_id)!, own(prism.LastShape(edge)))
    const wall = own(prism.Generated(edge))
    if (wall.IsEmpty()) return new Error('Missing scaled cylinder wall')
    history.set(native.faces.get(start.faces[0])!, own(wall.First()))
  }
  if (history.size !== native.edges.size + native.faces.size)
    return new Error('Incomplete circular extrusion history')
  return {
    shape: own(prism.Shape()),
    moved: (s: TopoDS_Shape) => history.get(s)!,
  }
}

export function flipBody(oc: OpenCascadeInstance, body: Body): Body | Error {
  return withHandles((own) => {
    const { native, groups } = body.mesh
    const edges = [...native.edges].map(([id, shape]) => ({ id, shape }))
    const faces = groups.map(({ info }) => ({
      shape: native.faces.get(info.face_id)!,
      info,
    }))
    const mesh = tessellate(oc, own(native.shape.Reversed()), edges, faces)
    return mesh instanceof Error ? mesh : { ...body, mesh }
  })
}

/** Transform the exact shape and follow OCCT history for every pickable subshape.
 * Clones allocate new IDs in source order so KCL can remap tagged faces and edges. */
export function transformBody(
  oc: OpenCascadeInstance,
  body: Body,
  matrix: Matrix4,
  mode: 'transform' | 'copy' | 'mirror'
): Body | Error {
  return withHandles((own) => {
    const native = body.mesh.native
    const trsf = similarity(oc, own, matrix)
    if (trsf instanceof Error) return trsf
    const transformed = trsf
      ? moveShape(oc, own, native.shape, trsf)
      : body.adjacency.length &&
          !body.mesh.groups.some((g) => g.info.supportId) &&
          body.mesh.topology.brep.edges.every((edge) => edge.closed)
        ? scaleRoundExtrusion(oc, own, body, matrix)
        : scalePolyhedron(oc, own, body, matrix)
    if (transformed instanceof Error) return transformed
    const { shape, moved } = transformed
    const ids = new Map(
      childIds(body).map((id) => [
        id,
        mode === 'transform' ? id : crypto.randomUUID(),
      ])
    )
    const remap = (id: string) => ids.get(id) ?? id
    const faces = body.mesh.groups.map(({ info }) => ({
      shape: moved(native.faces.get(info.face_id)!),
      info: {
        ...info,
        sketchY:
          info.sketchY && vector(info.sketchY).transformDirection(matrix),
        featureId: info.featureId && remap(info.featureId),
        supportId: info.supportId && remap(info.supportId),
        face_id: remap(info.face_id),
        curve_id: info.curve_id ? remap(info.curve_id) : undefined,
      },
    }))
    const edges = [...native.edges].map(([id, edge]) => ({
      id: remap(id),
      shape: moved(edge),
    }))
    // OCCT corrects winding after a reflection. KCL instead keeps the
    // transformed parameterization until flipSurface explicitly reverses it.
    const oriented =
      mode !== 'mirror' && matrix.determinant() < 0
        ? own(shape.Reversed())
        : shape
    const mesh = tessellate(oc, oriented, edges, faces)
    if (mesh instanceof Error) return mesh
    const edgeInfo = (entry: Body['adjacency'][number]['original_info']) =>
      entry && { edge_id: remap(entry.edge_id), faces: entry.faces.map(remap) }
    const adjacency = body.adjacency.map((a) => ({
      original_info: edgeInfo(a.original_info),
      opposite_info: edgeInfo(a.opposite_info),
      adjacent_info: edgeInfo(a.adjacent_info),
      previous_adjacent_info: edgeInfo(a.previous_adjacent_info),
    }))
    return {
      ...body,
      mesh,
      adjacency,
      frame: matrix.clone().multiply(body.frame ?? new Matrix4()),
      volume:
        body.volume === undefined
          ? undefined
          : body.volume * Math.abs(matrix.determinant()),
    }
  })
}

export function copyBodies(
  oc: OpenCascadeInstance,
  bodies: Map<string, Body>,
  id: string,
  cmd: CopyCommand
) {
  const source = bodies.get(cmd.entity_id)
  if (!source) return new Error('Expected an OpenCascade body to copy')
  const placementsToCopy = placements(
    cmd,
    boundsCenter(oc, source.mesh.native.shape)
  )
  return copyInstances(
    oc,
    bodies,
    placementsToCopy.map((matrix) => ({
      source,
      matrix,
      object_id: cmd.type === 'entity_clone' ? id : crypto.randomUUID(),
    })),
    'copy'
  )
}

export function mirrorBodies(
  oc: OpenCascadeInstance,
  bodies: Map<string, Body>,
  ids: string[],
  origin: Point3d,
  normal: Point3d
) {
  const n = vector(normal).normalize()
  if (!n.lengthSq()) return new Error('Expected a nonzero mirror normal')
  const reflect = (v: Vector3) => v.reflect(n)
  const matrix = around(
    new Matrix4().makeBasis(
      reflect(new Vector3(1, 0, 0)),
      reflect(new Vector3(0, 1, 0)),
      reflect(new Vector3(0, 0, 1))
    ),
    origin
  )
  const instances = []
  for (const id of ids) {
    const source = bodies.get(id)
    if (!source) return new Error('Unknown OpenCascade mirror body')
    instances.push({ source, matrix, object_id: crypto.randomUUID() })
  }
  return copyInstances(oc, bodies, instances, 'mirror')
}

function copyInstances(
  oc: OpenCascadeInstance,
  bodies: Map<string, Body>,
  instances: { source: Body; matrix: Matrix4; object_id: string }[],
  mode: 'copy' | 'mirror'
) {
  const copies = new Map<string, Body>()
  const info: FaceEdgeInfo[] = []
  let committed = false
  try {
    for (const { source, matrix, object_id } of instances) {
      const copy = transformBody(oc, source, matrix, mode)
      if (copy instanceof Error) return copy
      copies.set(object_id, copy)
      info.push({
        object_id,
        faces: [...copy.mesh.native.faces.keys()],
        edges: [...copy.mesh.native.edges.keys()],
      })
    }
    for (const [key, copy] of copies) bodies.set(key, copy)
    committed = true
    return info
  } finally {
    if (!committed)
      for (const copy of copies.values()) copy.mesh.native.dispose()
  }
}
