import {
  BufferGeometry,
  CylinderGeometry,
  DoubleSide,
  Line,
  LineSegments,
  LineBasicMaterial,
  Mesh,
  MeshBasicMaterial,
  Vector3,
  type Group,
} from 'three'
import { sample, type PlanarFace, type Toolpath } from '@src/lib/cam/facing'

export interface PreviewOptions {
  bounds: boolean
  endpoints: boolean
  cutter: boolean
}

export function addPreview(scene: Group, face: PlanarFace, path?: Toolpath) {
  const highlight = new Mesh(
    new BufferGeometry().setFromPoints(face.vertices),
    new MeshBasicMaterial({
      color: 0x15a7e8,
      transparent: true,
      opacity: 0.38,
      side: DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    })
  )
  if (face.identity.uuid) scene.add(highlight)
  const preview = new Line(
    new BufferGeometry().setFromPoints(path?.positions ?? []),
    new LineBasicMaterial({
      color: 0x005d83,
      depthTest: false,
      transparent: true,
    })
  )
  const completed = new Line(
    preview.geometry.clone(),
    new LineBasicMaterial({
      color: 0xff8c00,
      depthTest: false,
      transparent: true,
    })
  )
  const radius = (path?.diameter ?? 1) / 2
  const cutter = new Mesh(
    new CylinderGeometry(radius, radius, 3 * radius, 40),
    new MeshBasicMaterial({
      color: 0xffb333,
      transparent: true,
      opacity: 0.8,
      depthTest: false,
    })
  )
  cutter.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), face.normal)
  preview.renderOrder = 1
  completed.renderOrder = 2
  cutter.renderOrder = 3
  if (path) {
    scene.add(preview, completed, cutter)
  }
  const bounds = new Line(
    new BufferGeometry().setFromPoints(
      path ? [...path.trace.bounds, path.trace.bounds[0]] : []
    ),
    new LineBasicMaterial({
      color: 0x9b51e0,
      depthTest: false,
      transparent: true,
    })
  )
  const marks: Vector3[] = []
  if (path) {
    const { bounds, endpoints, input } = path.trace
    const size = Math.min(
      Math.max(input.width, input.height) * 0.015,
      radius * 0.4
    )
    const axes = [bounds[1], bounds[3]].map((p) =>
      p.clone().sub(bounds[0]).setLength(size)
    )
    for (const point of endpoints) {
      for (const axis of axes)
        marks.push(point.clone().sub(axis), point.clone().add(axis))
    }
  }
  const endpoints = new LineSegments(
    new BufferGeometry().setFromPoints(marks),
    new LineBasicMaterial({
      color: 0x00896f,
      depthTest: false,
      transparent: true,
    })
  )
  bounds.renderOrder = 1
  endpoints.renderOrder = 4
  bounds.visible = endpoints.visible = false
  if (path) scene.add(bounds, endpoints)
  let previous = 0
  return {
    seek(fraction: number, options: PreviewOptions) {
      bounds.visible = options.bounds
      endpoints.visible = options.endpoints
      cutter.visible = options.cutter
      if (!path) return
      const { point, index } = sample(path, fraction)
      completed.geometry.setDrawRange(0, index + 1)
      const traveled = completed.geometry.getAttribute('position')
      const last = path.positions[previous]
      traveled.setXYZ(previous, last.x, last.y, last.z)
      traveled.setXYZ(index, point.x, point.y, point.z)
      traveled.needsUpdate = true
      previous = index
      cutter.position.copy(point).addScaledVector(face.normal, 1.5 * radius)
    },
    dispose() {
      for (const obj of [
        highlight,
        preview,
        completed,
        cutter,
        bounds,
        endpoints,
      ]) {
        scene.remove(obj)
        obj.geometry.dispose()
        obj.material.dispose()
      }
    },
  }
}
