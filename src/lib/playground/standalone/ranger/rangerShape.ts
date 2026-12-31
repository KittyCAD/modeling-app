import type { Human } from '@src/lib/playground/standalone/humanoid'
import * as T from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { SVGLoader } from 'three/examples/jsm/loaders/SVGLoader.js'
import wordmark from '@public/zoo-logo.svg?raw'
export const tau = Math.PI * 2

// Use the same artwork as Play, including in offline worlds. Only the
// outlines are shared. Each badge is fitted to its own surface.
let letters: T.Shape[] | undefined
export function zooMark(width: number) {
  letters ??= new SVGLoader()
    .parse(wordmark)
    .paths.flatMap((path) => path.toShapes())
  const geo = new T.ShapeGeometry(letters, 5).center().rotateX(Math.PI)
  const scale = width / 438
  return geo.scale(scale, scale, 1)
}
// A shared, tileable swatch in bind space so the fibre follows the pose.
let swatch: T.DataTexture
export function weather(
  geo: T.BufferGeometry,
  mat: T.MeshStandardMaterial,
  units = 1
) {
  if (!swatch) {
    const size = 256,
      data = new Uint8Array(size * size * 4)
    let seed = 743
    const noise = () =>
      (seed = (Math.imul(seed, 1664525) + 1013904223) | 0) / 2147483648
    const fields = [4, 8, 16, 32, 64].map((n) => {
      const values = Array.from({ length: n * n }, noise)
      return (x: number, y: number) => {
        const a = (x * n) / size,
          b = (y * n) / size,
          i = Math.floor(a),
          j = Math.floor(b)
        const row = (k: number) =>
          T.MathUtils.lerp(
            values[k * n + i],
            values[k * n + ((i + 1) % n)],
            a - i
          )
        return T.MathUtils.lerp(row(j), row((j + 1) % n), b - j)
      }
    })
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const wash = fields.reduce((v, f) => v + f(x, y), 0)
        const thread = Math.sin((tau * x) / 4) + Math.sin((tau * y) / 4)
        const value = T.MathUtils.clamp(
          Math.round(211 + 7 * wash + 11 * thread + 22 * noise()),
          95,
          255
        )
        data.set([value, value, value, 255], 4 * (x + size * y))
      }
    swatch = new T.DataTexture(data, size, size)
    swatch.wrapS = swatch.wrapT = T.RepeatWrapping
    swatch.magFilter = T.LinearFilter
    swatch.minFilter = T.LinearMipmapLinearFilter
    swatch.generateMipmaps = true
    swatch.needsUpdate = true
  }
  const p = geo.attributes.position,
    uv = new Float32Array(2 * p.count)
  for (let i = 0; i < p.count; i++) {
    uv[i * 2] = ((p.getX(i) + 0.71 * p.getZ(i)) * units) / 171
    uv[i * 2 + 1] =
      ((p.getY(i) - 0.56 * p.getZ(i) + 0.13 * p.getX(i)) * units) / 171
  }
  geo.setAttribute('uv', new T.BufferAttribute(uv, 2))
  // Share the immutable weave pixels, keeping texture settings local to each material.
  mat.map ??= swatch.clone()
  mat.color.setScalar(1.21)
  mat.roughness = 0.98
}
export function mount(h: Human, bone: string) {
  const group = h.anchor(bone)
  group.scale.setScalar(0.001)
  return group
}

// Bind-space millimetres. Bake each rigid accessory set into one draw.
export function atelier(parent: T.Group, fibres = false) {
  const xyz: number[] = [],
    rgb: number[] = [],
    indices: number[] = [],
    coords: number[] = []
  function put(
    geo: T.BufferGeometry,
    color: number,
    x = 0,
    y = 0,
    z = 0,
    tilt = 0,
    turn = 0
  ) {
    geo.rotateZ(tilt).rotateY(turn).translate(x, y, z)
    const p = geo.attributes.position,
      base = xyz.length / 3,
      c = new T.Color(color)
    for (let i = 0; i < p.count; i++) {
      xyz.push(p.getX(i), p.getY(i), p.getZ(i))
      rgb.push(c.r, c.g, c.b)
      if (fibres) coords.push(0, 0.6)
    }
    for (let i = 0; i < (geo.index?.count ?? p.count); i++)
      indices.push(base + (geo.index?.getX(i) ?? i))
    geo.dispose()
  }
  function box(
    c: number,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    r = 2,
    tilt = 0,
    turn = 0
  ) {
    put(new RoundedBoxGeometry(w, h, d, 2, r), c, x, y, z, tilt, turn)
  }
  function oval(
    c: number,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    tilt = 0,
    turn = 0
  ) {
    put(new T.SphereGeometry(1, 18, 12).scale(w, h, d), c, x, y, z, tilt, turn)
  }
  function grid(
    c: number,
    n: number,
    m: number,
    fn: (u: number, v: number) => number[]
  ) {
    let k = xyz.length / 3
    const col = new T.Color(c)
    for (let j = 0; j <= m; j++)
      for (let i = 0; i <= n; i++, k++) {
        const [x, y, z, l = 1] = fn(i / n, j / m)
        if (fibres) coords.push(i / n, j / m)
        xyz.push(x, y, z)
        rgb.push(col.r * l, col.g * l, col.b * l)
        if (i < n && j < m)
          indices.push(k, k + 1, k + n + 1, k + 1, k + n + 2, k + n + 1)
      }
  }
  // Horizontal sections [height, lateral centre, depth centre, radii x/z]
  function loft(c: number, rows: number[][], n = 32) {
    grid(c, n, rows.length - 1, (u, v) => {
      const [y, x, z, w, d] = rows[Math.round(v * (rows.length - 1))]
      return [x + w * Math.sin(u * tau), y, z + d * Math.cos(u * tau)]
    })
  }
  function lock(
    c: number,
    path: number[][],
    flat = 1,
    sides = 9,
    steps = path.length * 3
  ) {
    const curve = new T.CatmullRomCurve3(
      path.map(([x, y, z]) => new T.Vector3(x, y, z))
    )
    let a = new T.Vector3(1, 0, 0),
      b = new T.Vector3(),
      p = new T.Vector3()
    grid(c, sides, steps, (u, v) => {
      if (!u) {
        p = curve.getPoint(v)
        const t = curve.getTangent(v)
        if (Math.abs(t.dot(a)) > 0.999) a.set(0, 1, 0)
        b.crossVectors(t, a).normalize()
        a.crossVectors(b, t).normalize()
      }
      const f = v * (path.length - 1),
        i = Math.min(path.length - 2, Math.floor(f))
      const r = T.MathUtils.lerp(path[i][3], path[i + 1][3], f - i)
      const q = p
        .clone()
        .addScaledVector(a, r * Math.cos(tau * u))
        .addScaledVector(b, r * flat * Math.sin(tau * u))
      return [q.x, q.y, q.z, 0.91 + 0.09 * Math.cos(tau * u * 3)]
    })
  }
  function finish(worn = false) {
    const geo = new T.BufferGeometry()
    geo.setAttribute('position', new T.Float32BufferAttribute(xyz, 3))
    geo.setAttribute('color', new T.Float32BufferAttribute(rgb, 3))
    geo.setIndex(indices)
    geo.computeVertexNormals()
    const mesh = new T.Mesh(
      geo,
      new T.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.74,
        side: T.DoubleSide,
      })
    )
    if (worn) weather(geo, mesh.material)
    if (fibres) {
      // Stripe each curved lock from root to tip. Filter the fine strands
      // when they shrink below pixel width at normal play distance.
      geo.setAttribute('uv', new T.Float32BufferAttribute(coords, 2))
      mesh.material.roughness = 0.54
      mesh.material.defines = { USE_UV: '' }
      mesh.material.onBeforeCompile = (shader) => {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <color_fragment>',
          `
          #include <color_fragment>
          float strand=vUv.x*6.2831853+.037*sin(vUv.y*9.0+vUv.x*18.85);
          float visible=1.-smoothstep(.018,.13,fwidth(strand));
          float variation=(.1*cos(strand*17.)+.13*cos(strand*31.)+.135*sin(strand*59.))*visible;
          diffuseColor.rgb *= (.67+.36*smoothstep(.0,.39,vUv.y)+variation)*vec3(.91,.95,1.14);
        `
        )
      }
    }
    mesh.castShadow = true
    parent.add(mesh)
    return mesh
  }
  return { grid, loft, lock, box, oval, put, finish }
}
