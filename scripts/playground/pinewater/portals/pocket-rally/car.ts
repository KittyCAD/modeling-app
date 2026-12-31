import { BoxGeometry, CylinderGeometry, Group, Mesh, MeshStandardMaterial } from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'

// The original project uses its own KCL export. This self-contained hatchback
// uses the 3.5 m body, 2.3 m wheelbase and 70 cm tires of the stylized-car sample.
export function rallyCar() {
  const car = new Group()
  car.name = 'Sunset Special'
  const paint = (color: number) => new MeshStandardMaterial({ color, roughness: 0.42 })
  const red = paint(0xee3824), cream = paint(0xfff4c7), trim = paint(0x151325)
  const glass = paint(0x173751), brake = paint(0xff1226), amber = paint(0xff9b21)
  brake.emissive.setHex(0xb5040f)
  const cube = new BoxGeometry()
  function box(material: MeshStandardMaterial, x: number, y: number, z: number,
    width: number, height: number, length: number, radius = 0) {
    const node = new Mesh(radius ? new RoundedBoxGeometry(width, height, length, 2, radius) : cube, material)
    if (!radius) node.scale.set(width, height, length)
    node.position.set(x,y,z)
    car.add(node)
    return node
  }
  box(trim, 0, 0.37, 0, 1.59, 0.38, 3.44, 0.11)
  box(red, 0, 0.68, 0, 1.8, 0.59, 3.5, 0.14)
  box(trim, 0, 0.45, 1.71, 1.82, 0.17, 0.16, 0.044)
  box(trim, 0, 0.74, 1.731, 1.7, 0.24, 0.07, 0.03)
  box(cream, 0, 0.73, 1.781, 0.39, 0.14, 0.04, 0.012)
  // Raked windscreen, inset rear glass and slim pillars.
  const cabin = new BoxGeometry(1.63, 0.56, 2.27)
  const points = cabin.attributes.position
  for (let i = 0; i < points.count; i++) {
    if (points.getY(i) <= 0) continue
    points.setX(i, points.getX(i) * 0.84)
    points.setZ(i, points.getZ(i) * 0.61 + 0.15)
  }
  cabin.computeVertexNormals()
  const windows = new Mesh(cabin, glass)
  windows.position.set(0, 1.236, 0.17)
  car.add(windows)
  box(red, 0, 1.53, 0.32, 1.45, 0.105, 1.49, 0.05)
  box(trim, 0, 1.112, 1.451, 1.87, 0.066, 0.229, 0.023)
  const steel = paint(0x797587)
  steel.metalness = 0.45
  const exhaust = new CylinderGeometry(0.108, 0.108, 0.26, 16)
  const bore = new CylinderGeometry(0.078, 0.078, 0.03, 16)
  box(brake, 0, 1.49, 1.08, 0.48, 0.042, 0.045, 0.012)
  for (let i = 0; i < 4; i++)
    box(trim, 0, 1.06 + i * 0.106, 1.264 - i * 0.055, 1.33 - i * 0.042, 0.016, 0.023)
  for (let i = -2; i <= 2; i++)
    box(trim, i * 0.17, 0.277, 1.71, 0.035, 0.176, 0.2, 0.012)
  const rubber = new CylinderGeometry(0.35, 0.35, 0.27, 20)
  const rim = new CylinderGeometry(0.201, 0.201, 0.29, 12)
  for (const side of [-1, 1]) {
    for (const z of [-1.15, 1.15]) {
      for (const tire of [new Mesh(rubber, trim), new Mesh(rim, cream)]) {
        tire.rotation.z = Math.PI / 2
        tire.position.set(side * 0.842, 0.35, z)
        car.add(tire)
      }
    }
    box(cream, side * 0.64, 0.736, -1.751, 0.363, 0.166, 0.044, 0.023)
    box(red, side * 0.926, 1.043, -0.713, 0.21, 0.117, 0.17, 0.038)
    const pillar = box(red, side * 0.746, 1.23, 1.161, 0.09, 0.65, 0.105)
    pillar.rotation.set(-0.48, 0, side * 0.22)
    box(trim, side * 0.52, 1.034, 1.465, 0.06, 0.15, 0.079)
    box(brake, side * 0.506, 0.745, 1.778, 0.365, 0.13, 0.03, 0.015)
    box(amber, side * 0.763, 0.745, 1.778, 0.112, 0.13, 0.03, 0.015)
    box(red, side * 0.918, 1.135, 1.45, 0.048, 0.154, 0.32, 0.018)
    box(cream, side * 0.51, 0.741, 1.796, 0.28, 0.025, 0.011)
    for (const pipe of [new Mesh(exhaust, steel), new Mesh(bore, trim)]) {
      pipe.rotation.x = Math.PI / 2
      pipe.position.set(side * 0.57, 0.303, pipe.geometry === bore ? 1.864 : 1.73)
      car.add(pipe)
    }
    const x = side * 0.158
    box(cream, x, 1.585, 0.32, 0.211, 0.009, 1.431)
    box(cream, x, 0.978, -1.258, 0.211, 0.009, 0.691)
    box(cream, x, 0.978, 1.452, 0.211, 0.009, 0.321)
  }
  return car
}
