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
  // Copies receive new segment IDs but retain the same ordered profile.
  sourceSegment?: string
  holeIndex?: number
  segments: string[]
  points: ProfilePoint[]
  circle?: Extract<Profile, { type: 'circle' }>
}
export type SketchPath = {
  // Closing a legacy path creates a Solid2D. Its placement can change
  // independently of the outer path that subtract2d reads as a cutter.
  closedProfile?: { plane: SketchPlane; outer: Contour }
  queryPlane?: SketchPlane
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
  for (const {
    points,
    segments,
    circle,
    holeIndex,
    sourceSegment,
  } of path.contours) {
    if (
      (circle || points.some((p) => p.via)) &&
      Math.abs(sx - sy) > 1e-9 * Math.max(sx, sy)
    )
      return new Error(
        'Nonuniform scale would turn a circular arc into an ellipse'
      )
    contours.push({
      holeIndex,
      sourceSegment: sourceSegment ?? segments[0],
      segments: copy ? segments.map(() => crypto.randomUUID()) : segments,
      points: points.map((p) => ({
        ...scale(p),
        via: p.via && scale(p.via),
        controls: p.controls?.map(scale),
      })),
      circle: circle && {
        ...circle,
        x: circle.x * sx,
        y: circle.y * sy,
        radius: circle.radius * sx,
      },
    })
  }
  // A region point is expressed in the support plane. Preserve that
  // coordinate system while the profile moves within it. If the normal
  // changes, the new plane defines the next sketch coordinates.
  const reference = path.queryPlane ?? path.plane
  const normal = vec(reference.x_axis).cross(reference.y_axis).normalize()
  const parallel =
    Math.abs(x.dot(normal)) < sx * 1e-10 && Math.abs(y.dot(normal)) < sy * 1e-10
  const origin = new Vector3().setFromMatrixPosition(axes)
  const offset = origin.clone().sub(reference.origin).dot(normal)
  return {
    closedProfile: copy ? undefined : path.closedProfile,
    queryPlane:
      !copy && parallel
        ? {
            ...reference,
            origin: vec(reference.origin).addScaledVector(normal, offset),
          }
        : undefined,
    frame: matrix.clone().multiply(path.frame ?? new Matrix4()),
    plane: {
      ...path.plane,
      origin,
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
  // A pattern can extend one open path. Zoo returns object IDs only for
  // disconnected copies, so close() still receives one sketch for a gear.
  const seed = path?.contours.length === 1 ? path.contours[0] : undefined
  const chain =
    seed &&
    !seed.circle &&
    seed.segments.length &&
    cmd.type !== 'entity_clone' &&
    vec(seed.points[0]).distanceTo(vec(seed.points.at(-1)!)) > 1e-5
      ? { points: [...seed.points], segments: [...seed.segments] }
      : undefined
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
      if (chain) {
        const inPlane = inverse.clone().multiply(basis(moved.plane))
        const point = (p: Point3d) => {
          const { x, y, z } = vec(p).applyMatrix4(inPlane)
          return { x, y, z }
        }
        const copy = moved.contours[0]
        const start = point(copy.points[0])
        if (
          vec(chain.points.at(-1)!).distanceTo(start) < 1e-5 &&
          Math.abs(inPlane.elements[2]) < 1e-9 &&
          Math.abs(inPlane.elements[6]) < 1e-9
        ) {
          for (const p of copy.points.slice(1))
            chain.points.push({
              ...point(p),
              via: p.via && point(p.via),
              controls: p.controls?.map(point),
            })
          chain.segments.push(...copy.segments)
          continue
        }
      }
      paths.set(object_id, moved)
      copies.push({
        object_id,
        faces: [],
        edges: moved.contours.flatMap((c) => c.segments),
      })
    }
  }
  if (path && seed && chain && chain.segments.length > seed.segments.length) {
    path.contours = [chain]
    path.cells = undefined
  }
  return copies
}

// A patterned tool may have its own origin and axes. Store its outer boundary
// in the target frame so later copies and transforms move the entire profile.
export function addSketchHole(target: SketchPath, tool: SketchPath) {
  const outer = tool.closedProfile?.outer ?? tool.contours[0]
  if (
    !outer ||
    !target.contours.length ||
    target === tool ||
    target.contours.slice(1).some((c) => c.holeIndex === undefined)
  )
    return new Error('Expected a legacy profile and a separate hole')
  const matrix = basis(target.plane)
    .invert()
    .multiply(basis(tool.closedProfile?.plane ?? tool.plane))
  const m = matrix.elements
  // Legacy subtract2d projects a parallel tool onto the target sketch.
  // The cassette cuts one spline profile into several offset sprockets.
  if (Math.abs(m[2]) > 1e-9 || Math.abs(m[6]) > 1e-9)
    return new Error('Expected parallel sketch profiles')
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
      controls: p.controls?.map(local),
    })),
    circle: circle && { ...circle, ...local({ ...circle, z: 0 }) },
  })
  target.cells = undefined
}

// Mirror in sketch coordinates so the extrusion normal stays on the original
// plane. An endpoint on the axis joins the two halves into one continuous path.
export function mirrorSketch(path: SketchPath, axis: Point3d, origin: Point3d) {
  const length = Math.hypot(axis.x, axis.y)
  if (!length) return new Error('Expected a nonzero sketch mirror axis')
  const nx = -axis.y / length,
    ny = axis.x / length
  const distance = (p: Point3d) => (p.x - origin.x) * nx + (p.y - origin.y) * ny
  const onAxis = (p: Point3d) => Math.abs(distance(p)) < 1e-5
  const reflect = (p: Point3d) => {
    const d = distance(p)
    return { x: p.x - 2 * d * nx, y: p.y - 2 * d * ny, z: 0 }
  }
  const contours: Contour[] = []
  let joined = false
  for (const contour of path.contours) {
    const { circle, holeIndex } = contour
    let { points, segments } = contour
    const ids = () => segments.map(() => crypto.randomUUID())
    if (circle) {
      contours.push({
        holeIndex,
        circle: { ...circle, ...reflect({ ...circle, z: 0 }) },
        segments: ids(),
        points: points.map(reflect),
      })
      continue
    }
    if (!segments.length) return new Error('Cannot mirror an empty sketch')
    const first = points[0],
      last = points.at(-1)!
    if (Math.hypot(first.x - last.x, first.y - last.y) < 1e-7) {
      // Drop the shared straight edge of a closed half before joining.
      const seam = segments.findIndex(
        (_, i) =>
          !points[i + 1].controls &&
          !points[i + 1].via &&
          onAxis(points[i]) &&
          onAxis(points[i + 1])
      )
      if (seam >= 0) {
        points = [
          points[seam + 1],
          ...points.slice(seam + 2),
          ...points.slice(1, seam + 1),
        ]
        segments = [...segments.slice(seam + 1), ...segments.slice(0, seam)]
      }
    }
    const prepend = onAxis(points[0])
    const append = onAxis(points.at(-1)!)
    if (!prepend && !append) {
      contours.push({
        holeIndex,
        segments: ids(),
        points: points.map((p) => ({
          ...reflect(p),
          via: p.via && reflect(p.via),
          controls: p.controls?.map(reflect),
        })),
      })
      continue
    }
    if (path.contours.length !== 1)
      return new Error('Joining a mirrored profile requires a single contour')
    joined = true
    // Reversal moves each incoming curve to the opposite endpoint and
    // reverses the order of its spline controls.
    const reversed: ProfilePoint[] = points
      .map((p, i) => ({
        ...reflect(p),
        controls: points[i + 1]?.controls?.map(reflect).reverse(),
        via: points[i + 1]?.via && reflect(points[i + 1].via!),
      }))
      .reverse()
    const copy = ids()
    const combined = prepend
      ? [...reversed, ...points.slice(1)]
      : [...points, ...reversed.slice(1)]
    const edges = prepend ? [...copy, ...segments] : [...segments, ...copy]
    const perpendicular = (a: Point3d, b: Point3d) =>
      Math.abs((b.x - a.x) * ny - (b.y - a.y) * nx) < 1e-8
    const join = segments.length
    if (
      !combined[join].controls &&
      !combined[join].via &&
      !combined[join + 1].controls &&
      !combined[join + 1].via &&
      perpendicular(combined[join - 1], combined[join])
    ) {
      combined.splice(join, 1)
      edges.splice(prepend ? join - 1 : join, 1)
    }
    if (prepend && append) {
      combined[combined.length - 1] = {
        ...combined[0],
        via: combined.at(-1)?.via,
        controls: combined.at(-1)?.controls,
      }
      if (
        edges.length > 2 &&
        !combined[1].controls &&
        !combined[1].via &&
        !combined.at(-1)?.controls &&
        !combined.at(-1)?.via &&
        perpendicular(combined[0], combined[1])
      ) {
        combined.shift()
        combined[combined.length - 1] = combined[0]
        edges.shift()
      }
    }
    contours.push({ points: combined, segments: edges })
  }
  return { joined, sketch: { plane: path.plane, frame: path.frame, contours } }
}
