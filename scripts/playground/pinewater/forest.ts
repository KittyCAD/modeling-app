import * as T from 'three'
import { seedRandom } from './world'

const { sin, cos, PI } = Math
const V = T.Vector3

function texture(size: number, paint: (ctx: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const context = canvas.getContext('2d')
  if (!context) {
    throw new Error('Missing forest texture context')
  }
  paint(context)
  const map = new T.CanvasTexture(canvas)
  map.colorSpace = T.SRGBColorSpace
  map.anisotropy = 4
  return map
}

// Long fissures overlaid with flaking plates of bark.
function bark() {
  const rnd = seedRandom()
  const map = texture(512, (ctx) => {
    ctx.fillStyle = '#998377'
    ctx.fillRect(0, 0, 512, 512)
    for (let i = 0; i < 19000; i++) {
      const x = rnd() * 512
      const y = rnd() * 512
      const w = (1 + rnd() * 11) / (1 + i * 0.00075)
      const h = w * (2 + rnd() * 6)
      const v = Math.floor(55 + rnd() * 180)
      ctx.fillStyle = `rgba(${v},${v * 0.9},${0.8 * v},0.58)`
      for (const top of [y, y - 512]) {
        ctx.beginPath()
        ctx.moveTo(x, top)
        ctx.lineTo(x + w, top + h * 0.15)
        ctx.lineTo(x + w * 0.63, top + h)
        ctx.lineTo(x - w * 0.3, top + h * 0.8)
        ctx.fill()
      }
    }
  })
  map.wrapT = T.RepeatWrapping
  return map
}

// Draw a whole spray, down to individual needles. The same spray is bent
// around a branch axis in 3D, keeping the silhouette porous at every angle.
function spray(leafy: boolean) {
  const rnd = seedRandom()
  return texture(768, (ctx) => {
    ctx.lineCap = 'round'
    function stroke(
      x: number,
      y: number,
      x2: number,
      y2: number,
      width: number,
      color: string
    ) {
      ctx.strokeStyle = color
      ctx.lineWidth = width
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.lineTo(x2, y2)
      ctx.stroke()
    }
    const wood = leafy ? '#62402a' : '#716052'
    stroke(0, 384, 708, 384, 10, wood)
    for (const sign of [-1, 1]) {
      for (let i = 0; i < 11; i++) {
        const t = (i + rnd() * 0.89) / 11
        const x = 19 + 642 * t
        const dx = (72 + rnd() * 92) * (1 - t * 0.55)
        const dy =
          sign *
          (157 + rnd() * 141) *
          (leafy ? 0.71 + 0.29 * sin(t * PI) : 1 - t * 0.48)
        stroke(x, 384, x + dx, 384 + dy, 5, wood)
        const heading = Math.atan2(dy, dx)
        for (let k = 0; k < 15; k++) {
          const u = (k + rnd()) / 15
          const a = heading + (k % 2 ? 0.68 : -0.68) * (1 - u * 0.56)
          const length = (45 + rnd() * 58) * (1 - t * 0.63)
          const x0 = x + dx * u,
            y0 = 384 + dy * u
          const vx = length * cos(a),
            vy = length * sin(a)
          stroke(x0, y0, x0 + vx, y0 + vy, 3, wood)
          const shade = 0.7 + rnd() * 0.45
          for (let j = 0; j < (leafy ? 4 : 24); j++) {
            const f = rnd()
            const px = x0 + vx * f,
              py = y0 + vy * f
            const angle = a + (j % 2 ? 1 : -1) * (0.4 + rnd() * 0.95)
            const v = Math.round((170 + 70 * f + 20 * rnd()) * shade)
            if (leafy) {
              const r = 7 + rnd() * 14
              ctx.fillStyle =
                'rgb(' +
                v +
                ',' +
                v * (0.68 + rnd() * 0.47) +
                ',' +
                v * 0.74 +
                ')'
              ctx.beginPath()
              ctx.ellipse(px, py, r, r * 0.57, angle, 0, PI * 2)
              ctx.fill()
              stroke(
                px,
                py,
                px + cos(angle) * r,
                py + sin(angle) * r,
                1,
                '#ffeda755'
              )
            } else {
              const r = 9 + rnd() * 14
              stroke(
                px,
                py,
                px + cos(angle) * r,
                py + sin(angle) * r,
                2.6,
                `rgb(${v},${v},${v})`
              )
            }
          }
        }
      }
    }
  })
}

function branchGeometry(segments: number) {
  const pos: number[] = [],
    uv: number[] = [],
    colors: number[] = [],
    indices: number[] = []
  // Two folded planes share a curved spine. Dim the sheltered inner leaves.
  for (const upright of [false, true]) {
    for (let i = 0; i <= segments; i++) {
      const t = i / segments
      for (const side of [-1, 0, 1]) {
        const j = pos.length / 3
        const dip = -0.092 * sin(PI * t)
        const light = 0.57 + t * 0.73 + Math.abs(side) * 0.31
        const s = side * 0.5
        pos.push(
          t,
          dip + (upright ? s * 0.65 : -Math.abs(s) * 0.22),
          upright ? s * 0.18 : s
        )
        uv.push(t, s + 0.5)
        colors.push(light, light, light)
        if (i && side !== -1) {
          indices.push(j - 4, j - 3, j, j - 4, j, j - 1)
        }
      }
    }
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
  g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  g.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  g.setIndex(indices)
  return g
}

export type Tree = {
  x: number
  z: number
  h: number
  deciduous: boolean
  shrub?: number
}

// Keep each tree's variation independent of its neighbours and position.
export function treeRandom(height: number) {
  let seed = Math.imul(Math.round(height * 1000000), 2654435761)
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
}

// Retain geometry, textures, materials and WebGL buffers across stand edits.
// Only a capacity increase needs a replacement instance buffer.
export function plantBatch(
  scene: T.Scene,
  geometry: T.BufferGeometry,
  material: T.Material,
  cast = true
) {
  let mesh: T.InstancedMesh | undefined
  let count = 0
  let dirty = false
  function put(matrix: T.Matrix4, tint: T.Color) {
    if (!mesh || count === mesh.instanceMatrix.count) {
      const next = new T.InstancedMesh(
        geometry,
        material,
        Math.max(128, count * 2)
      )
      next.receiveShadow = true
      next.castShadow = cast
      next.instanceMatrix.setUsage(T.DynamicDrawUsage)
      if (mesh) {
        next.instanceMatrix.array.set(mesh.instanceMatrix.array)
        next.setColorAt(0, tint)
        if (mesh.instanceColor && next.instanceColor) {
          next.instanceColor.array.set(mesh.instanceColor.array)
        }
        scene.remove(mesh)
        mesh.dispose()
      }
      mesh = next
      scene.add(mesh)
    }
    dirty = true
    mesh.setMatrixAt(count, matrix)
    mesh.setColorAt(count++, tint)
  }
  function finish() {
    if (!mesh) {
      return
    }
    if (dirty || mesh.count !== count) {
      mesh.count = count
      mesh.instanceMatrix.needsUpdate = true
      if (mesh.instanceColor) {
        mesh.instanceColor.needsUpdate = true
      }
      mesh.boundingSphere = null
      mesh.boundingBox = null
      dirty = false
    }
    count = 0
  }
  return {
    put,
    finish,
    cursor: () => count,
    keep: (end: number) => {
      count = end
    },
  }
}

export function addForest(scene: T.Scene) {
  const clock = { value: 0 }
  const transform = new T.Object3D()
  const batches: ReturnType<typeof plantBatch>[] = []
  function batch(geometry: T.BufferGeometry, material: T.Material) {
    const group = plantBatch(scene, geometry, material)
    batches.push(group)
    return (color: T.Color) => {
      transform.updateMatrix()
      group.put(transform.matrix, color)
    }
  }

  const bough = branchGeometry(2)
  const shoot = branchGeometry(1)
  function foliage(map: T.Texture, small = false) {
    const material = new T.MeshLambertMaterial({
      map,
      vertexColors: true,
      alphaTest: small ? 0.16 : 0.39,
      alphaToCoverage: true,
      side: T.DoubleSide,
    })
    material.onBeforeCompile = (shader) => {
      shader.uniforms.treeTime = clock
      shader.vertexShader =
        'uniform float treeTime;\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
        vec3 origin = instanceMatrix[3].xyz;
        float wave = dot(origin.xz,vec2(0.71,0.48)) + treeTime*1.65;
        transformed.y += position.x*position.x*(0.016*sin(wave) + 0.006*sin(wave*2.7+origin.y));`
        )
    }
    return batch(small ? shoot : bough, material)
  }
  const pineMap = spray(false)
  const needles = foliage(pineMap)
  const shoots = foliage(pineMap, true)
  const leafMap = spray(true)
  const leaves = foliage(leafMap)
  const shrubs = foliage(leafMap, true)
  const barkMap = bark()
  const barkMaterial = new T.MeshLambertMaterial({ map: barkMap })
  const trunk = new T.CylinderGeometry(0.09, 1, 1, 11, 10, true)
  const vertices = trunk.attributes.position
  for (let i = 0; i < vertices.count; i++) {
    const t = vertices.getY(i) + 0.5
    const angle = Math.atan2(vertices.getX(i), vertices.getZ(i))
    const scale =
      1 +
      0.08 * sin(5 * angle) +
      Math.exp(-20 * t) * (0.4 + 0.2 * cos(angle * 4))
    vertices.setX(i, vertices.getX(i) * scale + sin(t * 6) * 0.09)
    vertices.setZ(i, vertices.getZ(i) * scale)
    trunk.attributes.uv.setY(i, t * 6)
  }
  trunk.computeVertexNormals()
  const stem = batch(trunk, barkMaterial)
  const limb = batch(new T.CylinderGeometry(0.36, 1, 1, 6, 1), barkMaterial)
  const up = new V(0, 1, 0)
  function wood(
    from: T.Vector3,
    to: T.Vector3,
    r: number,
    color: T.Color,
    main = false
  ) {
    const axis = to.clone().sub(from)
    transform.position.lerpVectors(from, to, 0.5)
    transform.scale.set(r, axis.length(), r)
    transform.quaternion.setFromUnitVectors(up, axis.normalize())
    if (main) {
      stem(color)
    } else {
      limb(color)
    }
  }

  // Preserve existing ranges whenever both the tree and the buffer offset
  // still match. Regenerate moved trees from the original seed to avoid drift.
  let previous: Tree[] = []
  let offsets: number[][] = []
  function plant(trees: Tree[]) {
    const starts: number[][] = []
    for (const [i, { x, z, h, deciduous, shrub }] of trees.entries()) {
      const prior = previous[i]
      const start = batches.map((b) => b.cursor())
      starts.push(start)
      if (
        prior &&
        prior.x === x &&
        prior.z === z &&
        prior.h === h &&
        prior.shrub === shrub &&
        prior.deciduous === deciduous &&
        start.every((offset, k) => offset === offsets[i][k])
      ) {
        batches.forEach((b, k) => {
          b.keep(offsets[i + 1][k])
        })
        continue
      }
      const rnd = treeRandom(h)
      if (shrub !== undefined) {
        const color = new T.Color(shrub).lerp(
          new T.Color('#93ad46'),
          rnd() * 0.46
        )
        for (let i = 0; i < 13; i++) {
          const incline = 0.18 + i * 0.108
          const yaw = i * 2.4 + rnd() * 0.39
          const size = h * (0.77 + rnd() * 0.44)
          transform.position.set(
            x + 0.084 * h * cos(yaw),
            h * 0.06,
            z + 0.084 * h * sin(yaw)
          )
          transform.rotation.set(rnd() * 0.76 - 0.38, -yaw, incline, 'YZX')
          transform.scale.set(size, size * 0.7, size * 0.83)
          shrubs(
            color.clone().multiplyScalar(0.82 + incline * 0.95 + rnd() * 0.32)
          )
        }
        continue
      }
      const base = new V(x, -0.06, z)
      const tip = new V(
        x + h * (rnd() - 0.5) * 0.065,
        h,
        z + h * (rnd() - 0.5) * 0.065
      )
      const young = h < 4.5 && !deciduous
      const r = (0.016 * h + (young ? 0.009 : 0.034)) * (0.86 + rnd() * 0.32)
      const barkColor = new T.Color(
        deciduous ? '#e1cfc3' : '#c6a693'
      ).multiplyScalar(0.66 + rnd() * 0.51)
      wood(base, tip, r, barkColor, !young)
      for (let i = 0; !young && i < 6; i++) {
        const a = i * 1.047 + rnd() * 0.6
        const d = r * (1.6 + rnd() * 1.65)
        wood(
          new V(x, r * 1.5, z),
          new V(x + d * cos(a), -0.05, z + d * sin(a)),
          r * 0.51,
          barkColor
        )
      }
      const angle = rnd() * PI * 2
      if (deciduous) {
        const gold = new T.Color('#ffbc36').lerp(
          new T.Color('#eb5b26'),
          rnd() * 0.88
        )
        const radius = h * 0.29
        for (let i = 0; i < 13; i++) {
          const a = angle + i * 2.4
          const t = i / 13
          const origin = base.clone().lerp(tip, 0.36 + t * 0.53)
          const width = radius * (1 - t * 0.58) * (0.68 + rnd() * 0.4)
          const joint = origin
            .clone()
            .add(
              new V(
                cos(a) * width * 0.53,
                h * (0.13 - t * 0.08),
                sin(a) * width * 0.53
              )
            )
          wood(origin, joint, r * (0.42 - t * 0.26), barkColor)
          const tint = gold.clone().lerp(new T.Color('#ffe47e'), rnd() * 0.38)
          for (const fork of [-1, 1]) {
            const yaw = a + fork * (0.36 + rnd() * 0.6)
            const end = joint
              .clone()
              .add(
                new V(
                  cos(yaw) * width * 0.48,
                  h * (0.052 + rnd() * 0.09),
                  sin(yaw) * width * 0.48
                )
              )
            wood(joint, end, r * (0.21 - t * 0.14), barkColor)
            for (let j = 0; j < 6; j++) {
              transform.position.lerpVectors(joint, end, 0.35 + rnd() * 0.65)
              transform.rotation.set(
                rnd() * PI,
                -yaw + 2.4 * j,
                rnd() * 1.6 - 0.35,
                'YZX'
              )
              transform.scale.setScalar(h * (0.091 + rnd() * 0.051))
              leaves(
                tint.clone().multiplyScalar(1.05 + rnd() * 0.64 + t * 0.52)
              )
            }
          }
        }
        continue
      }

      const low = young ? 0.1 : Math.max(2.32 / h, 0.25 + rnd() * 0.19)
      const green = new T.Color('#42745b').lerp(
        new T.Color('#859c43'),
        rnd() * 0.75
      )
      const radius = h * ((young ? 0.26 : 0.18) + rnd() * 0.075)
      // Share the simpler folded spray across the dense outer stands.
      const outer = x > 15 || z < -7 || z > 20
      const pine = young || outer ? shoots : needles
      // A few sun-starved lower branches, then living whorls spiralling up the leader.
      for (let i = 0; !young && i < 8; i++) {
        const a = angle + i * 2.4
        const d = radius * (0.1 + rnd() * 0.35)
        const origin = base.clone().lerp(tip, low * (0.49 + rnd() * 0.51))
        wood(
          origin,
          origin.clone().add(new V(d * cos(a), d * (rnd() - 0.59), d * sin(a))),
          r * 0.16,
          barkColor
        )
      }
      const rings = Math.round(young ? 4 + h : outer ? 5 + h * 0.58 : 7 + h * 0.86)
      for (let i = 0; i < rings; i++) {
        const t = i / rings
        const level = low + t * (1 - low)
        const length = radius * (1 - t) ** 0.68
        const n = (young ? 3 : outer ? 4 : 5) + Math.floor(rnd() * 3)
        for (let j = 0; j < n; j++) {
          const yaw = angle + i * 2.4 + (j * PI * 2) / n + rnd() * 0.38
          transform.position.lerpVectors(
            base,
            tip,
            level + (rnd() - 0.5) * 0.037
          )
          transform.rotation.set(
            rnd() * 0.85 - 0.43,
            -yaw,
            -0.24 + rnd() * 0.4 + t * t * 0.76,
            'YZX'
          )
          const size = length * (0.59 + rnd() * 0.64)
          transform.scale.set(size, size * 0.68, size * 0.82)
          pine(green.clone().multiplyScalar(0.94 + rnd() * 0.79 + t * 0.61))
        }
      }
    }

    starts.push(batches.map((b) => b.cursor()))
    previous = trees
    offsets = starts
    for (const batch of batches) {
      batch.finish()
    }
  }
  return {
    plant,
    tick(timeSeconds: number) {
      clock.value = timeSeconds
    },
  }
}
