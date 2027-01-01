import type { SolidMesh, SolidModel } from '@src/lib/kcl/scene/solidMeshes'
import { ExtrudeGeometry, Path, Shape } from 'three'

// A separate, explicitly labeled training assembly for the Home workspace.
export function guideFixture(): SolidModel {
  const parts: SolidMesh[] = []
  function add(
    label: string,
    shape: Shape,
    height: number,
    x: number,
    y: number,
    z: number
  ) {
    const mesh = new ExtrudeGeometry(shape, {
      depth: height,
      bevelEnabled: false,
      curveSegments: 36,
    })
    mesh.translate(x, y, z)
    mesh.computeBoundingBox()
    const box = mesh.boundingBox
    if (!box) {
      return
    }
    const positions = new Float32Array(mesh.getAttribute('position').array)
    mesh.dispose()
    parts.push({
      label,
      key: `example:${label}`,
      min: box.min.toArray(),
      max: box.max.toArray(),
      positions,
    })
  }
  function circle(r: number) {
    const s = new Shape()
    s.absarc(0, 0, r, 0, Math.PI * 2, false)
    return s
  }
  function hole(s: Shape, r: number, x = 0, y = 0) {
    const p = new Path()
    p.absarc(x, y, r, 0, Math.PI * 2, true)
    s.holes.push(p)
  }
  const base = new Shape()
  base
    .moveTo(-55, -42)
    .lineTo(55, -42)
    .quadraticCurveTo(65, -42, 65, -32)
    .lineTo(65, 32)
    .quadraticCurveTo(65, 42, 55, 42)
    .lineTo(-55, 42)
    .quadraticCurveTo(-65, 42, -65, 32)
    .lineTo(-65, -32)
    .quadraticCurveTo(-65, -42, -55, -42)
    .closePath()
  for (const x of [-50, 50]) {
    for (const y of [-28, 28]) {
      hole(base, 5.5, x, y)
    }
  }
  const mount = circle(36),
    ring = circle(24)
  for (const s of [base, mount, ring]) {
    hole(s, 15)
  }
  const axes = [
    [29, 0],
    [0, 29],
    [-29, 0],
    [0, -29],
  ]
  for (const [x, y] of axes) {
    hole(base, 3, x, y)
    hole(mount, 3.2, x, y)
  }
  add('Base plate', base, 9, 0, 0, 0)
  add('Guide flange', mount, 12, 0, 0, 9)
  add('Locating collar', ring, 11, 0, 0, 21)
  for (const [i, [x, y]] of axes.entries()) {
    const head = circle(5)
    const socket = new Path()
    for (let k = 0; k < 6; k++) {
      const angle = (Math.PI * k) / 3
      if (!k) {
        socket.moveTo(2.6, 0)
      } else {
        socket.lineTo(2.6 * Math.cos(angle), 2.6 * Math.sin(angle))
      }
    }
    socket.closePath()
    head.holes.push(socket)
    add(`Socket cap ${i + 1}`, head, 6, x, y, 21)
  }
  return { file: 'Flange fixture', parts }
}
