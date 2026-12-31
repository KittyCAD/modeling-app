import * as T from 'three'
import { addAlpine } from './alpine'
import { addBank } from './bank'
import { addField } from './field'
import { addForest } from './forest'
import { addHomestead } from './homestead'
import { addLake } from './lake'
import { addPier } from './pier'
import stands from './stands.json'
import { addUnderstory } from './understory'
import { shore, type Wall } from './world'

export function addGrove(
  scene: T.Scene,
  walls: Wall[],
  renderer: T.WebGLRenderer
) {
  addAlpine(scene)
  addPier(scene)
  addBank(scene)
  const lake = addLake(scene, renderer)
  scene.fog = new T.FogExp2('#c3d5dc', 0.012)
  const light = new T.DirectionalLight('#ffe4ba', 2.48)
  light.position.set(-21, 19, 11.9)
  light.castShadow = true
  light.shadow.mapSize.set(2048, 2048)
  Object.assign(light.shadow.camera, {
    left: -23,
    right: 23,
    top: 23,
    bottom: -23,
    near: 0.4,
    far: 75,
  })
  light.shadow.normalBias = 0.025
  light.shadow.bias = -0.00028
  light.shadow.radius = 2.65
  scene.add(light, new T.HemisphereLight('#d5e7ff', '#d0ac88', 1.53))

  const edges = new T.Shape()
  for (let z = -11; z <= 27; z += 0.25) {
    const x = shore(z)
    if (z === -11) {
      edges.moveTo(x, -z)
    } else {
      edges.lineTo(x, -z)
    }
  }
  edges.lineTo(30, -27)
  edges.lineTo(30, 11)
  const ground = new T.Mesh(
    new T.ShapeGeometry(edges),
    new T.MeshLambertMaterial()
  )
  ground.rotation.x = -Math.PI / 2
  ground.receiveShadow = true
  ground.userData.castSurface = true
  scene.add(ground)
  const pathPoints: T.Vector3[] = []
  const tracks: number[][] = []
  function path(points: number[][], width: number) {
    const curve = new T.CatmullRomCurve3(
      points.map(([x, z]) => new T.Vector3(x, 0, z))
    )
    const list = curve.getSpacedPoints(Math.ceil(curve.getLength() * 2))
    for (const pt of list) {
      pathPoints.push(pt)
      tracks.push([pt.x, pt.z, width + 0.085])
    }
  }
  path(
    [
      [-2, 22],
      [-3, 12],
      [-1.6, 7.5],
      [-4.6, 3],
      [-5, -0.3],
    ],
    0.96
  )
  path(
    [
      [-1.6, 7],
      [2, 5.85],
      [5.2, 3.5],
      [5.5, -0.5],
    ],
    0.94
  )
  path(
    [
      [-3.1, 5.1],
      [-7, 6.3],
      [-11.8, 6],
    ],
    0.75
  )

  const field = addField(scene, ground, tracks, walls)
  const wind = addUnderstory(scene, pathPoints)
  const forest = addForest(scene)
  const firstTree = walls.length
  let treeCount = 0

  function plant(rows: number[][]) {
    const bounds: Wall[] = []
    const trees = rows.map(([x, z, h, hardwood], i) => {
      const r = h < 4.5 && !hardwood ? 0.09 : i < rows.length - 8 ? 0.22 : hardwood ? 0.2 : 0.25
      bounds.push({ minX: x - r, maxX: x + r, minZ: z - r, maxZ: z + r })
      return { x, z, h, deciduous: !!hardwood }
    })
    forest.plant(wind.plant(trees))
    field.shadeTrees(bounds)
    walls.splice(firstTree, treeCount, ...bounds)
    treeCount = bounds.length
    renderer.shadowMap.needsUpdate = true
  }
  plant(stands)
  function applyStands(rows: unknown): boolean {
    if (!Array.isArray(rows) || rows.length > 512) {
      return false
    }
    for (const row of rows) {
      if (
        !Array.isArray(row) ||
        row.length !== 4 ||
        !row.every(Number.isFinite)
      ) {
        return false
      }
      const [x, z, h, kind] = row
      if (
        Math.abs(x) > 100 ||
        Math.abs(z) > 100 ||
        h <= 0 ||
        h > 60 ||
        (kind !== 0 && kind !== 1)
      ) {
        return false
      }
    }
    plant(rows)
    return true
  }
  const home = addHomestead(scene)
  function update(time: number, camera: T.Camera) {
    field.tick(time, camera)
    forest.tick(time)
    wind.tick(time)
    home(time, camera)
    lake(time, camera)
  }
  return Object.assign(update, { applyStands, tracks })
}
