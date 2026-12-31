import * as T from 'three'
import { lakeCenter, seedRandom, swimLimit } from './world'

const { sin, cos, abs, floor, exp, max, min, pow } = Math
const tau = 2 * Math.PI
const lerp = (a: number, b: number, t: number) => a + (b - a) * t
const clamp = (x: number) => max(0, min(1, x))
const ease = (t: number) => t * t * (3 - 2 * t)
const smooth = (a: number, b: number, t: number) =>
  ease(clamp((t - a) / (b - a)))

// Continuous seeded bedrock. Reuse the elevation field for every treeline root.
function relief() {
  const random = seedRandom()
  const values = Float32Array.from({ length: 65536 }, () => 2 * random() - 1)
  return (x: number, z: number) => {
    const cellX = floor(x),
      cellZ = floor(z)
    const u = ease(x - cellX),
      v = ease(z - cellZ)
    const a = (cellZ & 255) << 8,
      b = ((cellZ + 1) & 255) << 8,
      l = cellX & 255,
      r = (cellX + 1) & 255
    return lerp(
      lerp(values[a + l], values[a + r], u),
      lerp(values[b + l], values[b + r], u),
      v
    )
  }
}

// The outlying spruce are two intersecting, alpha-tested sprays per tree.
// A single atlas supplies four branch patterns and a varying lit edge.
function sprays(random: () => number) {
  const c = document.createElement('canvas')
  c.width = 768
  c.height = 512
  const ctx = c.getContext('2d')!
  ctx.lineCap = 'round'
  function twig(
    x: number,
    y: number,
    u: number,
    v: number,
    w: number,
    b: number
  ) {
    ctx.strokeStyle = 'rgb(' + b + ',' + b + ',' + b + ')'
    ctx.beginPath()
    ctx.lineWidth = w
    ctx.moveTo(x, y)
    ctx.lineTo(u, v)
    ctx.stroke()
  }
  for (let k = 0; k < 4; k++) {
    const x = 96 + 192 * k
    twig(x, 508, x, 50, 7, 91)
    twig(x, 242, x, 4, 2, 184)
    for (let j = 0; j < 122; j++) {
      const t = 1 - j / 122
      const width = pow(t, 0.73) * (40 + random() * 45) * (j % 2 ? -1 : 1)
      const y = 10 + 410 * t + random() * 14
      const h = abs(width) * (0.25 + 0.35 * random())
      const light = floor(
        89 + random() * 63 + (1 - t) * 58 + (width > 0 ? 30 : 0)
      )
      twig(x, y, x + width, y + h, 1.8 + t * 3, light - 24)
      for (let i = 0; i < 37; i++) {
        const u = random(),
          d = 1 - u
        const sx = x + u * width,
          sy = y + h * u
        const w = (0.2 + 0.8 * d) * (0.28 + 0.72 * t)
        twig(
          sx,
          sy,
          sx + (random() - 0.5) * w * 21 + width * 0.07,
          sy + w * (random() * 64 - 19) - 3,
          1.4 + w * 5,
          light + floor(random() * 36)
        )
      }
    }
  }
  const map = new T.CanvasTexture(c)
  map.anisotropy = 4
  return map
}

export function addAlpine(scene: T.Scene) {
  const f = relief(),
    random = seedRandom()
  // Several asymmetric ridges leave a lower pass directly beneath the sun.
  function height(a: number, r: number) {
    const x = cos(a) * r,
      z = sin(a) * r
    const pass = 1 - 0.68 * exp(-39 * (1 - cos(a - 2.625)))
    if (r < 76) {
      const delta =
        r -
        39.4 -
        2.5 * sin(6 * a + 0.32) -
        1.23 * cos(14 * a) +
        1.2 * f(0.25 * x, 0.25 * z)
      const rough =
        1.12 * f(0.27 * x, 0.27 * z) +
        0.57 * f(0.74 * x, 0.74 * z) +
        0.23 * f(1.5 * x, 1.5 * z)
      const mass =
        6.3 + 4.1 * f(0.092 * x, 0.092 * z) + 2 * f(0.16 * x, 0.16 * z) + rough
      return (
        min(0.64 * delta, 1.2 + rough * 0.68) +
        smooth(1, 19, delta) * mass * pass
      )
    }
    const back = r > 114
    const wave = back
      ? 9 * cos(6 * a + 0.8) + 7 * sin(a * 11)
      : 6 * sin(4 * a + 2.1)
    const center = back ? 145 : 94
    const offset = r - center - wave
    const summit = back
      ? 39 + 10 * sin(7 * a - 1.68) + 9 * cos(11 * a + 1.13) + 6 * sin(20 * a)
      : 21 + 6 * cos(7 * a + 0.5)
    const shape = back ? 1.08 : 0.74
    const y = summit - abs(offset) * shape
    const q = x + 0.7 * f(x * 0.22, z * 0.22),
      s = z + 0.8 * f(x * 0.22 + 13, z * 0.22)
    const ridge = (u: number, v: number) => 0.54 - abs(f(u, v))
    const shelves =
      12 * ridge(q * 0.071, s * 0.071) +
      6.8 * ridge(q * 0.152, s * 0.152) +
      3.3 * ridge(q * 0.31, s * 0.31) +
      1.9 * ridge(q * 0.75, s * 0.75) +
      0.91 * f(q * 1.5, s * 1.5)
    const peak = (y + shelves * (back ? 1.14 : 0.78)) * pass
    return max(0, peak) * smooth(0, back ? 21 : 10, r - (back ? 114 : 76))
  }
  const geo = new T.BufferGeometry()
  const pos: number[] = [],
    index: number[] = []
  // Move terrain, tree roots and scree together while retaining the ridge profiles.
  const expansion = swimLimit - 33
  const basin = new T.Group()
  basin.position.set(lakeCenter.x, 0, lakeCenter.z)
  scene.add(basin)
  // Sunlight depends on bearing, never the ratio of new to old terrain radii.
  const sunFacing = (x: number, z: number) =>
    clamp((-0.875 * x + 0.484 * z) / Math.hypot(x, z))
  const cols = 960
  const surface = (start: number, end: number, rows: number) => {
    for (let j = 0; j <= rows; j++) {
      const r = lerp(start, end, j / rows),
        base = pos.length / 3
      for (let i = 0; i < cols; i++) {
        const a = (tau * i) / cols
        pos.push((r+expansion) * cos(a), height(a, r), (r+expansion) * sin(a))
        if (!j) continue
        const k = base + i,
          l = base + ((i + 1) % cols)
        index.push(k - cols, l - cols, k, l - cols, l, k)
      }
    }
  }
  surface(33, 75, 43)
  surface(76, 113, 40)
  surface(114, 176, 74)
  geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
  geo.setIndex(index)
  geo.computeVertexNormals()
  const n = geo.getAttribute('normal')
  const field: number[] = []
  const cold = new T.Color('#58728a'),
    rock = new T.Color('#b9af9e'),
    ice = new T.Color('#abc3da'),
    snow = new T.Color('#fff4e6')
  const valley = new T.Color('#254442'),
    spruce = new T.Color('#4c6854'),
    shore = new T.Color('#888375')
  const haze = new T.Color('#c2d3de'),
    amber = new T.Color('#ffe2ba')
  const c = new T.Color(),
    frost = c.clone(),
    mist = c.clone()
  for (let i = 0; i < n.count; i++) {
    const x = pos[i * 3],
      y = pos[i * 3 + 1],
      z = pos[i * 3 + 2]
    const r = Math.hypot(x, z) - expansion,
      ny = n.getY(i)
    const sun = clamp(-0.75 * n.getX(i) + 0.57 * ny + 0.34 * n.getZ(i))
    const grit = f(0.77 * x, 0.77 * z) + 0.5 * f(1.61 * x, 1.61 * z)
    if (r > 114) {
      const line = 32 + 5.5 * f(0.08 * x, 0.08 * z) + 3.5 * grit
      const snowDepth = smooth(line - 2, line + 2, y + 8 * ny - 6)
      c.copy(cold)
        .lerp(rock, smooth(0.32, 0.95, sun))
        .multiplyScalar(0.67 + 0.25 * ny + 0.17 * grit)
      frost.copy(ice).lerp(snow, smooth(0.16, 0.84, sun))
      c.lerp(frost, snowDepth * smooth(0.22, 0.69, ny + snowDepth * 0.09))
    } else {
      c.copy(valley)
        .lerp(spruce, sun)
        .multiplyScalar(
          0.57 + 0.16 * grit + 0.25 * ny + 0.25 * f(0.31 * x, 0.31 * z)
        )
      if (r < 75)
        c.lerp(
          shore,
          (1 - smooth(0.1, 1.2, y + grit * 0.27)) * (0.48 + 0.37 * sun)
        )
      else c.lerp(cold, smooth(9, 26, y) * 0.78)
    }
    const light = sunFacing(x, z)
    mist.copy(haze).lerp(amber, pow(light, 10) * 0.74)
    const fog =
      clamp((r - 33) * 0.0048) * (0.52 + 0.7 * exp(-max(y, 0) * 0.084))
    c.lerp(mist, fog + 0.055 * light).toArray(field, i * 3)
  }
  geo.setAttribute('color', new T.Float32BufferAttribute(field, 3))
  // Wind-scoured rock faces break through the snow on steep slopes.
  const cliff = new T.ShaderMaterial({
    vertexShader: `
      attribute vec3 color;
      varying vec3 p,base,n;
      void main(){
        base=color; p=position; n=normal;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader: `
      varying vec3 p,base,n;
      float hash(vec2 v){
        vec3 h = fract(vec3(v.xyx)*vec3(.107,.1137,.1131));
        h+=dot(h,h.yzx+19.19);
        return fract((h.x+h.y)*h.z);
      }
      float f(vec2 v){
        vec2 i=floor(v),u=fract(v);u=u*u*(3.-2.*u);
        return mix(mix(hash(i),hash(i+vec2(1.,0.)),u.x),mix(hash(i+vec2(0.,1.)),hash(i+1.),u.x),u.y);
      }
      void main(){
        float r=length(p.xz)-${expansion.toFixed(1)};
        vec3 face=normalize(cross(dFdx(p),dFdy(p)));
        vec2 st=vec2(p.x+p.z*.65,p.z*.56-p.x*.32+p.y*.4);
        float g=f(st*1.37)+.57*f(st*3.57)+.34*f(st*7.4)-.95;
        vec3 color=base;
        if(r>76.){
          float cracks=f(st*.4+g*.22)-.5+g*.72;
          float slope=face.y*.35+n.y*.65+cracks*.37;
          float light=clamp(dot(normalize(n+.3*face),vec3(-.82,.53,.23)),0.,1.);
          vec3 stone=mix(vec3(.088,.13,.184),vec3(.49,.432,.365),light);
          float high=smoothstep(21.,45.,p.y+6.*g)*smoothstep(114.,124.,r);
          float cap=smoothstep(.34,.59,slope+.12*high);
          color=mix(color,mix(stone,color,.34),high*(1.-cap));
          color*=1.+(.3*cracks+.16*(light-.42))*(1.-cap*.75);
          if(r<114.)color=mix(color,vec3(.21,.302,.37),.16);
        } else {
          float shrubs=smoothstep(.35,.8,f(st*.62)+.8*g);
          color*=.65+.48*g+.125*f(p.xz*9.);
          color=mix(color,vec3(.055,.087,.047),shrubs*.61);
          color*=.66+.34*smoothstep(-.24,.27,p.y);
        }
        float glow=pow(max(0.,dot(normalize(p),normalize(vec3(-1.,.285,.565)))),24.);
        color+=vec3(.15,.094,.039)*glow;
        gl_FragColor=vec4(color,1.);
        #include <colorspace_fragment>
      }`,
  })
  const land = new T.Mesh(geo, cliff)
  land.name = 'Granite cirque and forested headlands'
  land.userData.castSurface = true
  basin.add(land)

  const points: number[] = [],
    uv: number[] = [],
    tint: number[] = [],
    tri: number[] = []
  const atlas = sprays(random)
  const shades = [0x102f2a, 0x1c3832, 0x274533, 0x284b42, 0x344f39, 0x172f2c]
  for (let i = 0; i < 6700; i++) {
    const a = tau * random(),
      r = 36.2 + random() ** 1.3 * 35,
      y = height(a, r)
    if (y < 0.17) continue
    const x = (r+expansion) * cos(a),
      z = (r+expansion) * sin(a)
    const hill = 1 + 0.32 * f(x * 0.24, z * 0.24)
    const h =
      (1.63 + random() ** 1.68 * 4.95) * hill * smooth(0.05, 2.4, y + 0.42)
    const w = h * (0.122 + random() * 0.137)
    const u = floor(random() * 4) * 0.25
    c.setHex(shades[floor(random() * shades.length)])
    // Sunlit mist separates the far shore from the darker local canopy.
    const glow = pow(sunFacing(x, z), 22)
    c.lerp(haze, 0.037 + (r - 38) * 0.0042)
    c.lerp(amber, glow * (0.06 + 0.012 * h))
    const yaw = a + random() * 0.74
    for (let j = 0; j < 2; j++) {
      const q = yaw + (j * Math.PI) / 2,
        dx = w * sin(q),
        dz = -w * cos(q),
        k = points.length / 3
      const b = y - 0.28 - 0.046 * h
      points.push(
        x - dx,
        b,
        z - dz,
        x + dx,
        b,
        z + dz,
        x + dx,
        b + h,
        z + dz,
        x - dx,
        b + h,
        z - dz
      )
      uv.push(u, 0, u + 0.25, 0, u + 0.25, 1, u, 1)
      for (let m = 0; m < 4; m++) {
        const s = m < 2 ? 0.43 : 1.55
        tint.push(c.r * s, c.g * s, c.b * s)
      }
      tri.push(k, k + 1, k + 2, k, k + 2, k + 3)
    }
  }
  const trees = new T.BufferGeometry()
  trees.setAttribute('position', new T.Float32BufferAttribute(points, 3))
  trees.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  trees.setAttribute('color', new T.Float32BufferAttribute(tint, 3))
  trees.setIndex(tri)
  const wood = new T.Mesh(
    trees,
    new T.MeshBasicMaterial({
      map: atlas,
      alphaTest: 0.34,
      side: T.DoubleSide,
      vertexColors: true,
      fog: false,
    })
  )
  wood.name = 'Spruce along the far shore'
  basin.add(wood)
  // Fallen scree and low thickets along the waterline, kept beyond the canoe limit.
  const lumps = new T.IcosahedronGeometry(1, 1)
  const verts = lumps.getAttribute('position'),
    colors: number[] = []
  for (let i = 0; i < verts.count; i++) {
    const x = verts.getX(i),
      y = verts.getY(i),
      z = verts.getZ(i)
    const s = 1 + 0.18 * f(x * 3 - z * 0.6, y * 3 + z * 1.7)
    verts.setXYZ(i, x * s, y * s, z * s)
    const t = 0.64 + 0.31 * y + 0.19 * f(x * 15 + z * 19, z * 11 + y * 24)
    colors.push(t, t, t)
  }
  lumps.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  lumps.computeVertexNormals()
  const skerries = new T.InstancedMesh(
    lumps,
    new T.MeshBasicMaterial({ vertexColors: true, fog: false }),
    1720
  )
  const piece = new T.Object3D()
  const granite = [0x696b69, 0x909087, 0x787665, 0x5d6261, 0x696352]
  let b = 0
  for (let i = 0; i < 215; i++) {
    const arc = (tau * i) / 215
    const size = 0.34 + random() ** 2 * 1.32
    for (let j = 0; j < 8; j++) {
      const a = arc + (random() - 0.5) * 0.113
      const s = (0.17 + random() * 0.62) * size
      let r = 39.4 + 2.5 * sin(6 * a + 0.32) + 1.23 * cos(14 * a)
      r = max(36, r + random() * 2.8 - 1.32)
      piece.position.set(
        (r+expansion) * cos(a),
        max(-0.52, height(a, r) - s * 0.36),
        (r+expansion) * sin(a)
      )
      piece.rotation.set(0.14 * random(), random() * tau, random() * 0.45)
      piece.scale.set(1.1 * s, 0.38 * s + random() * 0.35 * s, 0.88 * s)
      piece.updateMatrix()
      skerries.setMatrixAt(b, piece.matrix)
      skerries.setColorAt(
        b++,
        c.setHex(granite[floor(random() * granite.length)])
      )
    }
  }
  skerries.name = 'Far shore scree'
  basin.add(skerries)
}
