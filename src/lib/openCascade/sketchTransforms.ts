import { Box3, Matrix4, Vector3 } from 'three'
import type { Point3d, FaceEdgeInfo } from '@kittycad/lib'
import type { OpenCascadeInstance } from 'replicad-opencascadejs'
import {
  placements,
  boundsCenter,
  transformRegion,
  type CopyCommand,
} from '@src/lib/openCascade/bodyTransforms'
import type {
  OwnHandle,
  Profile,
  ProfilePoint,
  Section,
  SketchPlane,
} from '@src/lib/openCascade/geometry'
import type { Region } from '@src/lib/openCascade/regions'

export type Contour = {
  holeIndex?: number
  segments: string[]
  points: ProfilePoint[]
  circle?: Extract<Profile, { type: 'circle' }>
}
export type SketchPath = {
  plane: SketchPlane
  contours: Contour[]
  cells?: Region[]
  frame?: Matrix4
}
const vec = (p: Point3d) => new Vector3(p.x, p.y, p.z)
function basis(plane: SketchPlane) {
  const x = vec(plane.x_axis),
    y = vec(plane.y_axis)
  return new Matrix4()
    .makeBasis(x, y, new Vector3().crossVectors(x, y))
    .setPosition(vec(plane.origin))
}

export function transformPath(
  path: SketchPath,
  matrix: Matrix4,
  copy: boolean
): SketchPath | Error {
  const axes = matrix.clone().multiply(basis(path.plane))
  const x = new Vector3().setFromMatrixColumn(axes, 0),
    y = new Vector3().setFromMatrixColumn(axes, 1)
  const sx = x.length(),
    sy = y.length()
  if (!sx || !sy || Math.abs(x.dot(y)) > 1e-9 * sx * sy)
    return new Error('Invalid sketch transform')
  const scale = (p: Point3d) => ({ x: p.x * sx, y: p.y * sy, z: 0 })
  const contours: Contour[] = []
  for (const { points, segments, circle, holeIndex } of path.contours) {
    if (
      (circle || points.some((p) => p.via)) &&
      Math.abs(sx - sy) > 1e-9 * Math.max(sx, sy)
    )
      return new Error(
        'Nonuniform scale would turn a circular arc into an ellipse'
      )
    contours.push({
      holeIndex,
      segments: copy ? segments.map(() => crypto.randomUUID()) : segments,
      points: points.map((p) => ({ ...scale(p), via: p.via && scale(p.via) })),
      circle: circle && {
        ...circle,
        x: circle.x * sx,
        y: circle.y * sy,
        radius: circle.radius * sx,
      },
    })
  }
  return {
    frame: matrix.clone().multiply(path.frame ?? new Matrix4()),
    plane: {
      ...path.plane,
      origin: new Vector3().setFromMatrixPosition(axes),
      x_axis: x.normalize(),
      y_axis: y.normalize(),
    },
    contours,
  }
}

// 2D pattern offsets and centers are expressed in sketch coordinates.
export function copyProfiles(
  oc: OpenCascadeInstance,
  retain: OwnHandle,
  paths: Map<string, SketchPath>,
  regions: Map<string, Section>,
  id: string,
  cmd: CopyCommand
) {
  const section = regions.get(cmd.entity_id)
  const path = paths.get(cmd.entity_id)
  const plane = section?.plane ?? path?.plane
  if (!plane) return new Error('Unknown OpenCascade copy target')
  const frame = basis(plane),
    inverse = frame.clone().invert()
  const bounds = new Box3()
  for (const c of path?.contours ?? []) {
    if (c.circle) bounds.expandByPoint(vec({ ...c.circle, z: 0 }))
    else for (const p of c.points) bounds.expandByPoint(vec(p))
  }
  const center =
    section && 'region' in section
      ? boundsCenter(oc, section.region.face).applyMatrix4(inverse)
      : bounds.getCenter(new Vector3())
  const copies: FaceEdgeInfo[] = []
  const pattern =
    cmd.type === 'entity_circular_pattern'
      ? { ...cmd, axis: { x: 0, y: 0, z: 1 } }
      : cmd
  for (const local of placements(pattern, center)) {
    const matrix = frame.clone().multiply(local).multiply(inverse)
    const object_id = cmd.type === 'entity_clone' ? id : crypto.randomUUID()
    if (section) {
      const moved = transformRegion(oc, retain, section, matrix)
      if (moved instanceof Error) return moved
      const curves = moved.curves.map(() => crypto.randomUUID())
      regions.set(object_id, {
        ...moved,
        region: { ...moved.region, id: object_id },
        curves,
      })
      copies.push({ object_id, faces: [], edges: curves })
    } else if (path) {
      const moved = transformPath(path, matrix, true)
      if (moved instanceof Error) return moved
      paths.set(object_id, moved)
      copies.push({
        object_id,
        faces: [],
        edges: moved.contours.flatMap((c) => c.segments),
      })
    }
  }
  return copies
}

// A patterned tool may have its own origin and axes. Store its outer boundary
// in the target frame so later copies and transforms move the entire profile.
export function addSketchHole(target: SketchPath, tool: SketchPath) {
  const outer = tool.contours[0]
  if (
    !outer ||
    !target.contours.length ||
    target === tool ||
    target.contours.slice(1).some((c) => c.holeIndex === undefined)
  )
    return new Error('Expected a legacy profile and a separate hole')
  const matrix = basis(target.plane).invert().multiply(basis(tool.plane))
  const m = matrix.elements
  if (Math.abs(m[14]) > 1e-7 || Math.abs(m[2]) > 1e-9 || Math.abs(m[6]) > 1e-9)
    return new Error('Expected coplanar sketch profiles')
  const local = (p: Point3d) => {
    const { x, y } = vec(p).applyMatrix4(matrix)
    return { x, y, z: 0 }
  }
  const circle = outer.circle
  target.contours.push({
    holeIndex: target.contours.length - 1,
    segments: [...outer.segments],
    points: outer.points.map((p) => ({
      ...local(p),
      via: p.via && local(p.via),
    })),
    circle: circle && { ...circle, ...local({ ...circle, z: 0 }) },
  })
  target.cells = undefined
}
