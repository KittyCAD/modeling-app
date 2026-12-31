import layout from '@src/lib/playground/warehouse/layout.json'
import { factorySign } from '@src/lib/playground/warehouse/markings'
import {
  apronX,
  department,
  depth,
  docks,
  type Obstacle,
  width,
} from '@src/lib/playground/warehouse/site'
import * as T from 'three'

const navy = 0x183f60
const gold = 0xffb511
const red = 0xdd3820
const graphite = 0x303d48
const zinc = 0xa6b2b6
const white = 0xe8edef
const halfPi = Math.PI / 2
const ridge = depth / 2
const freightGate = Math.max(width - 12, apronX + 6)
const northFence = depth + 30

// Keep wear in the same places across restarts and visits to other projects.
function randomSource() {
  let seed = 7341
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
}

function paint(width: number, height = width) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  // biome-ignore lint/style/noNonNullAssertion: fresh HTML canvases in the WebGL game have a 2D context.
  return canvas.getContext('2d')!
}

function aggregate(random: () => number) {
  const surface = paint(1024)
  surface.fillStyle = '#aaa'
  surface.fillRect(0, 0, 1024, 1024)
  for (const size of [8, 32, 128, 512, 1024]) {
    const tile = paint(size)
    const pixels = tile.createImageData(size, size)
    for (let i = 0; i < pixels.data.length; i += 4) {
      const tone = 30 + 225 * random()
      pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = tone
      pixels.data[i + 3] = 255
    }
    tile.putImageData(pixels, 0, 0)
    surface.globalAlpha = size === 1024 ? 0.23 : 0.14
    surface.drawImage(tile.canvas, 0, 0, 1024, 1024)
  }
  // Paired wheel scuffs on a twelve metre tile.
  surface.strokeStyle = '#211a14'
  for (let i = 0; i < 13; i++) {
    const x = 320 + random() * 384
    const y = 320 + random() * 384
    const start = random() * 6
    const length = 0.15 + random()
    const radius = 85 + random() * 135
    for (const r of [radius, radius + 78]) {
      surface.globalAlpha = random() * 0.065
      surface.lineWidth = 11
      surface.beginPath()
      surface.arc(x, y, r, start, start + length)
      surface.stroke()
    }
  }
  const map = new T.CanvasTexture(surface.canvas)
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.anisotropy = 4
  return map
}

// Map the actual building coordinates, independent of how many solids share
// a unit box. The slab, its saw cuts and its wall shadows stay in register.
function surfaceMaterial(color: number, map: T.Texture, finish: string) {
  const material = new T.MeshLambertMaterial({ color, map })
  material.customProgramCacheKey = () => finish
  material.onBeforeCompile = (program) => {
    const varying = 'varying vec3 site;\n'
    program.vertexShader =
      varying +
      program.vertexShader.replace(
        '#include <project_vertex>',
        `#include <project_vertex>
      vec4 vertex = vec4(transformed,1.);
      #ifdef USE_INSTANCING
        vertex = instanceMatrix * vertex;
      #endif
      site = (modelMatrix * vertex).xyz;`
      )
    program.fragmentShader =
      varying +
      program.fragmentShader.replace('#include <map_fragment>', finish)
  }
  return material
}

// Analytical soft reflections of the two dominant sources on the polished
// slab avoid a second scene render for a mirror in every camera view.
const slab = `
  vec2 p = site.xz;
  vec2 surface = p + site.y * vec2(.91,1.21);
  float grain = texture2D(map, surface/12.).r;
  diffuseColor.rgb *= grain * (0.77 + 0.4 * texture2D(map, surface/37.).r);
  if (abs(site.y) < 0.001) {
    vec2 edge = min(vec2(${width}.,0.)-p,p+vec2(0.,${depth}.));
    float wall = min(edge.x,edge.y);
    vec2 grid = abs(mod(p+vec2(6.,${ridge / 2}.),vec2(12.,${ridge}.))-vec2(6.,${ridge / 2}.));
    float column = length(max(grid-vec2(0.28,0.34),vec2(0.)));
    float contact = 1.-0.58*exp(-max(0.,wall)*.93)-0.84*exp(-column*1.55);
    vec2 seam = abs(mod(p+3.,6.)-3.);
    vec2 px = max(fwidth(p),vec2(.005));
    vec2 cut = clamp((.009+px*.5-seam)/px,0.,1.) * min(vec2(1.),.024/px);
    float joint = max(cut.x,cut.y);
    vec2 pool = mod(p,vec2(12.,8.))-vec2(6.,4.);
    diffuseColor.rgb *= .76 + .54*exp(-dot(pool,pool)*.065);
    vec3 ray = site-cameraPosition;
    vec2 ceiling = p + ray.xz * (10.1/max(.04,-ray.y));
    vec2 d = abs(mod(ceiling,vec2(12.,8.))-vec2(6.,4.));
    float fixture = exp(-dot(d*d, vec2(.22,.43)));
    float inside = min(min(ceiling.x,${width}.-ceiling.x),min(-ceiling.y,${depth}.+ceiling.y));
    vec2 signs = step(vec2(0.),ray.xz);
    vec2 hit = mix(p+vec2(0.,${depth}.),vec2(${width}.,0.)-p,signs) / max(abs(ray.xz),vec2(.0001));
    float height = min(hit.x,hit.y) * -ray.y;
    float windowGlow = exp(-.048*pow(abs(height-8.2),2.)) * (.4 + .6*smoothstep(0.,3.,wall));
    totalEmissiveRadiance += vec3(.67,.85,1.) * grain * max(.0,contact) *
      (.26*fixture*smoothstep(-3.,5.,inside)+.27*windowGlow);
    diffuseColor.rgb *= max(.12,contact) * (1.-.67*joint);
  }
`

const siding = `
  vec2 p = vec2(site.x + site.z,site.y);
  float width = max(0.001,fwidth(p.x));
  float flute = abs(mod(p.x+.15,.30)-.15);
  float rib = 1. - smoothstep(.01,.037+width,flute);
  float reveal = abs(mod(p.x+.6,1.2)-.6);
  diffuseColor.rgb *= 1. - (.23 * rib + .32 * (1.-smoothstep(.0,.015+width,reveal))) * min(1.,.04/width);
  diffuseColor.rgb *= .88 + texture2D(map,p/6.).r*.18;
  if (site.y < 1.35) diffuseColor.rgb *= vec3(.026,.095,.185);
  if (site.y > 1.50 && site.y < 1.60) diffuseColor.rgb *= vec3(.08,.22,.4);
  float shade = abs(mod(site.x+6.,12.)-6.);
  if(site.x<-.2 || site.x>${width}.2) shade = abs(mod(site.z+${ridge / 2}.,${ridge}.)-${ridge / 2}.);
  diffuseColor.rgb *= .54+.46*smoothstep(0.,5.,site.y);
  diffuseColor.rgb *= .71+.29*smoothstep(.0,1.25,shade);
`

function finishes(random: () => number) {
  const map = aggregate(random)
  // The wall cut faces coincide with the jambs and lintels in the CAD model.
  const cladding = surfaceMaterial(0xdfe6e8, map, siding)
  cladding.polygonOffset = true
  cladding.polygonOffsetFactor = 1
  cladding.polygonOffsetUnits = 2
  const solid = (color: number) => new T.MeshLambertMaterial({ color })
  return {
    concrete: surfaceMaterial(0xc4c3bb, map, slab),
    block: solid(0x986847),
    timber: solid(0xdeb688),
    checker: surfaceMaterial(
      0x6b7a85,
      map,
      `
      vec2 hatch = site.xz * 18.;
      vec2 uv = fract(hatch) - .5;
      float direction = mod(floor(hatch.x)+floor(hatch.y),2.)*2.-1.;
      float tread = length(vec2(uv.x,4.*(uv.x+direction*uv.y)));
      float ridge = (1.-smoothstep(.29,.36,tread))*(1.-smoothstep(.15,.8,length(fwidth(hatch))));
      diffuseColor.rgb *= .59+.6*texture2D(map,site.xz/3.).r+.65*ridge;
    `
    ),
    asphalt: surfaceMaterial(
      0x717174,
      map,
      `
      float grain = texture2D(map,site.xz/12.).r;
      diffuseColor.rgb *= grain * (1.7*texture2D(map,site.xz/3.).r);
      if (site.y < -.25 && site.x > ${apronX}. && site.x < ${width}. && site.z > 0.) {
        float lane = abs(mod(site.x,12.)-6.);
        float axle = abs(lane-1.03);
        float track = exp(-pow(axle / (.23 + .015*site.z),2.));
        float traffic = 1.-smoothstep(18.,44.,site.z);
        diffuseColor.rgb *= 1.-traffic*(.36*track + .29*exp(-lane*lane*.71))*(1.75-grain);
        diffuseColor.rgb *= .53+.47*smoothstep(.2,2.,site.z);
      }
    `
    ),
    metal: cladding,
    shutter: surfaceMaterial(
      0xccd3d5,
      map,
      `
      float pixel = max(fwidth(site.y), .001);
      vec2 spacing = vec2(.45, .09);
      vec2 stroke = vec2(.022, .004);
      vec2 seam = abs(mod(site.y + spacing*.5, spacing) - spacing*.5);
      vec2 coverage = clamp((stroke + pixel)*.5 - seam, 0., pixel) / pixel;
      coverage = min(coverage, stroke / pixel) * smoothstep(vec2(1.), vec2(2.), spacing / pixel);
      diffuseColor.rgb *= .92 + .12 * texture2D(map,site.xy/3.).r;
      diffuseColor.rgb *= 1. - dot(coverage, vec2(.38, .09));
    `
    ),
    insulation: surfaceMaterial(
      0xcad2d4,
      map,
      `
      float rib = abs(mod(site.x,.30)-.15);
      diffuseColor.rgb *= .82+.18*smoothstep(.02,.07,rib);
      diffuseColor.rgb *= .62+.38*smoothstep(.0,1.35,abs(mod(site.x+6.,12.)-6.));
    `
    ),
    steel: new T.MeshStandardMaterial({
      color: 0x9cabb8,
      roughness: 0.38,
      metalness: 0.24,
    }),
    manufacturingTape: solid(0xe9e6d8),
    assemblyTape: solid(0x7cbcec),
    deliveryTape: solid(0xffcb39),
    packingTape: solid(0x42c4a6),
    portalTape: solid(0xa3b7be),
    officeGlass: new T.MeshBasicMaterial({
      color: 0xa4e1eb,
      transparent: true,
      opacity: 0.21,
      depthWrite: false,
    }),
    glass: new T.MeshBasicMaterial({
      color: 0xe0f4ff,
      transparent: true,
      opacity: 0.68,
      depthWrite: false,
      toneMapped: false,
    }),
    gravel: solid(0x907f70),
    vapor: solid(0x467784),
    zinc: solid(zinc),
    trim: solid(navy),
    rubber: solid(0x262b2f),
    yellow: solid(gold),
    roof: solid(0x95a4ad),
  } satisfies Record<string, T.Material>
}

// Batch small authored details by geometry and material, with per-instance
// colours for everything that shares a finish.
function batch(parent: T.Object3D) {
  const plain = new T.MeshLambertMaterial()
  const cube = new T.BoxGeometry()
  const round = new T.CylinderGeometry(0.5, 0.5, 1, 12)
  type Shapes = Map<
    T.BufferGeometry,
    Array<{ matrix: T.Matrix4; color: T.Color }>
  >
  const groups = new Map<T.Material, Shapes>()
  const transform = new T.Object3D()
  function shape(geometry: T.BufferGeometry, material: T.Material = plain) {
    const byShape: Shapes = groups.get(material) ?? new Map()
    groups.set(material, byShape)
    const list = byShape.get(geometry) ?? []
    byShape.set(geometry, list)
    return (
      color: number,
      x: number,
      y: number,
      z: number,
      w: number,
      h: number,
      d: number,
      rx = 0,
      ry = 0,
      rz = 0
    ) => {
      transform.position.set(x, y, z)
      transform.scale.set(w, h, d)
      transform.rotation.set(rx, ry, rz)
      transform.updateMatrix()
      list.push({ matrix: transform.matrix.clone(), color: new T.Color(color) })
    }
  }
  function flush() {
    for (const [material, group] of groups) {
      for (const [geometry, list] of group) {
        if (!list.length) {
          continue
        }
        const mesh = new T.InstancedMesh(geometry, material, list.length)
        mesh.castShadow = material === plain
        mesh.receiveShadow = material instanceof T.MeshLambertMaterial
        list.forEach(({ matrix, color }, index) => {
          mesh.setMatrixAt(index, matrix)
          mesh.setColorAt(index, color)
        })
        parent.add(mesh)
      }
    }
  }
  return { box: shape(cube), pipe: shape(round), shape, flush }
}

function overhead(scene: T.Group) {
  const cutaway = new T.Group()
  scene.add(cutaway)
  const { box, pipe, shape, flush } = batch(cutaway)
  const led = shape(
    new T.BoxGeometry(),
    new T.MeshBasicMaterial({ toneMapped: false })
  )
  const glow = paint(128)
  const shine = glow.createRadialGradient(64, 64, 0, 64, 64, 64)
  shine.addColorStop(0, 'rgba(235,250,255,.72)')
  shine.addColorStop(0.29, 'rgba(225,248,255,.31)')
  shine.addColorStop(1, 'rgba(197,240,255,0)')
  glow.fillStyle = shine
  glow.fillRect(0, 0, 128, 128)
  const halo = shape(
    new T.PlaneGeometry(),
    new T.MeshBasicMaterial({
      map: new T.CanvasTexture(glow.canvas),
      blending: T.AdditiveBlending,
      transparent: true,
      depthWrite: false,
    })
  )
  for (let x = 6; x < width; x += 12) {
    box(graphite, x, 10.29, -ridge, 0.15, 0.09, depth)
    for (let z = -3; z > -depth; z -= 6) {
      const length = 1.96 + Math.min(-z, z + depth) * 0.03
      pipe(zinc, x, 10.29 + length / 2, z, 0.024, length, 0.024)
    }
    for (let z = -4; z > -depth; z -= 8) {
      box(zinc, x, 10.17, z, 1.92, 0.105, 0.52)
      for (const offset of [-0.155, 0.155]) {
        led(0xf6fbff, x, 10.102, z + offset, 1.85, 0.056, 0.186)
      }
      halo(0xffffff, x, 10.065, z, 4.8, 2.6, 1, halfPi)
    }
  }

  // Sprinkler branch lines hung below the trusses and two central feed mains.
  for (const z of [-16, 16 - depth]) {
    pipe(red, width / 2, 10.13, z, 0.14, width, 0.14, 0, 0, halfPi)
    for (let x = 12; x < width; x += 24) {
      const from = z === -16 ? 0.04 : -depth - 0.04
      pipe(red, x + 0.67, 10.13, (z + from) / 2, 0.127, 16.08, 0.127, halfPi)
    }
  }
  for (let x = 2; x < width; x += 4) {
    const line = x % 12 === 6 ? x + 1 : x
    pipe(red, line, 10.21, -ridge, 0.055, depth, 0.055, halfPi)
    for (let z = -2; z > -depth; z -= 4) {
      pipe(zinc, line, 10.15, z, 0.033, 0.12, 0.033)
      pipe(gold, line, 10.09, z, 0.075, 0.018, 0.075)
    }
    for (let z = -3; z > -depth; z -= 6) {
      const height = 2.05 + Math.min(-z, z + depth) * 0.03
      pipe(zinc, line, 10.2 + height / 2, z, 0.017, height, 0.017)
    }
  }
  for (let x = 12; x < width; x += 12) {
    for (const z of [-16, 16 - depth]) {
      pipe(graphite, x - 0.28, 10.13, z, 0.19, 0.09, 0.19, 0, 0, halfPi)
    }
  }
  flush()
  return cutaway
}

type Details = ReturnType<typeof batch>

function exits({ shape, box }: Details) {
  const sign = paint(256, 96)
  sign.fillStyle = '#078253'
  sign.fillRect(0, 0, 256, 96)
  sign.fillStyle = '#f8fff8'
  sign.font = 'bold 80px sans-serif'
  sign.textAlign = 'center'
  sign.fillText('EXIT', 128, 77)
  const map = new T.CanvasTexture(sign.canvas)
  map.colorSpace = T.SRGBColorSpace
  const face = shape(
    new T.PlaneGeometry(),
    new T.MeshBasicMaterial({ map, toneMapped: false })
  )
  function exit(x: number, z: number, rotation: number) {
    const dx = Math.sin(rotation)
    const dz = Math.cos(rotation)
    box(graphite, x, 2.73, z, 0.7, 0.29, 0.13, 0, rotation)
    face(
      0xffffff,
      x + dx * 0.068,
      2.73,
      z + dz * 0.068,
      0.66,
      0.246,
      1,
      0,
      rotation
    )
    box(zinc, x, 2.97, z, 0.052, 0.24, 0.06)
    for (const side of [-1, 1]) {
      box(
        white,
        x + dz * side * 0.24,
        2.96,
        z - dx * side * 0.24,
        0.13,
        0.12,
        0.16,
        0.16,
        rotation
      )
    }
  }
  for (const z of [-4, 4 - depth]) {
    exit(-0.23, z, halfPi)
    exit(width + 0.23, z, -halfPi)
  }
  exit(6, -depth - 0.23, 0)
  exit(6, 0.23, Math.PI)
}

function interior(items: Details) {
  const { box, pipe, shape } = items
  exits(items)
  // Wall fans have a wire guard facing the aisle and weather louvers outside.
  const grille = shape(new T.TorusGeometry(1, 0.022, 4, 28))
  for (const side of [-1, 1]) {
    const x = side < 0 ? 0 : width
    for (const z of [-10, -27, -37]) {
      box(zinc, x + side * 0.24, 4.56, z, 0.22, 1.97, 1.97)
      box(graphite, x + side * 0.118, 4.56, z, 0.035, 1.88, 1.88)
      pipe(0x141f28, x + side * 0.08, 4.56, z, 1.69, 0.065, 1.69, 0, 0, halfPi)
      for (let i = 0; i < 3; i++) {
        box(
          zinc,
          x + side * 0.04,
          4.56,
          z,
          0.035,
          0.21,
          1.57,
          (i * Math.PI) / 3 + 0.25
        )
      }
      pipe(graphite, x, 4.56, z, 0.32, 0.14, 0.32, 0, 0, halfPi)
      for (const r of [0.24, 0.43, 0.63, 0.81]) {
        grille(graphite, x - side * 0.02, 4.56, z, r, r, r, 0, halfPi)
      }
      for (const angle of [0.52, -0.52, halfPi]) {
        box(graphite, x - side * 0.022, 4.56, z, 0.027, 0.026, 1.76, angle)
      }
      pipe(zinc, x + side * 0.17, 5.71, z + 0.74, 0.05, 0.56, 0.05)
      box(graphite, x + side * 0.49, 4.56, z, 0.15, 1.99, 1.99)
      for (let i = 0; i < 11; i++) {
        box(
          zinc,
          x + side * 0.6,
          3.73 + i * 0.166,
          z,
          0.18,
          0.035,
          1.92,
          0,
          0,
          -side * 0.55
        )
      }
    }
  }
  function bollard(x: number, z: number, y = 0) {
    box(graphite, x, y + 0.015, z, 0.28, 0.03, 0.28)
    pipe(gold, x, y + 0.59, z, 0.186, 1.13, 0.186)
    for (const h of [0.86, 1.03]) {
      pipe(graphite, x, y + h, z, 0.19, 0.078, 0.19)
    }
    pipe(zinc, x, y + 1.16, z, 0.18, 0.022, 0.18)
  }
  for (const x of [-0.75, 0.75]) {
    for (const z of [-17.18, -22.82]) {
      bollard(x, z)
    }
  }

  const status = shape(
    new T.BoxGeometry(),
    new T.MeshBasicMaterial({ toneMapped: false })
  )
  for (const bay of docks) {
    const x = bay.x + bay.width / 2
    for (const offset of [-2, 2]) {
      bollard(x + offset, -0.65)
      box(zinc, x + offset * 0.84, 3.24, 0.06, 0.082, 6.48, 0.105)
      pipe(graphite, x + offset * 0.855, 2, 0.03, 0.062, 4, 0.062)
    }
    box(graphite, x, 3.95, 0.12, 3.8, 0.32, 0.31)
    pipe(zinc, x, 3.76, 0.08, 0.114, 3.45, 0.114, 0, 0, halfPi)
    box(zinc, x + 2.18, 1.38, 0.18, 0.33, 0.57, 0.22)
    pipe(zinc, x + 2.18, 3.65, 0.2, 0.033, 4.05, 0.033)
    box(graphite, x + 2.18, 2.62, 0.1, 0.21, 0.46, 0.14)
    status(0xf1240e, x + 2.18, 2.72, 0.022, 0.13, 0.14, 0.035)
    box(graphite, x, 4.4, 0.59, 3.82, 0.15, 0.49)
    const tag = factorySign(bay.id.toUpperCase(), department(bay))
    plaque(items, tag, x, 5.42, 0.485, 4.2, 0)
    box(navy, x, 5.42, 0.46, 4.25, 1.1, 0.035)
    box(graphite, x + 2.31, 1.18, 0.55, 0.32, 0.69, 0.21)
    status(0x14e595, x + 2.31, 1.03, 0.671, 0.18, 0.18, 0.04)
    for (const y of [1.04, 1.36]) {
      box(graphite, x + 2.31, y + 0.12, 0.725, 0.25, 0.029, 0.17)
    }
    for (const side of [-1, 1]) {
      box(white, x + side * 2.56, 5.9, 0.68, 0.44, 0.19, 0.32)
      box(graphite, x + side * 2.56, 6, 0.68, 0.46, 0.11, 0.48)
      box(zinc, x + side * 1.36, 4.54, 0.61, 0.045, 0.58, 0.046, 0.82)
    }
    for (const [y, color] of [
      [1.49, 0x0b8366],
      [1.38, 0x333333],
      [1.27, red],
    ]) {
      pipe(color, x + 2.18, y, 0.054, 0.079, 0.06, 0.079, halfPi)
    }
  }

  // Steel column guards with replaceable panels and ankle-height anchors.
  for (let x = 12; x < width; x += 12) {
    for (const side of [-1, 1]) {
      box(gold, x, 0.52, -ridge + side * 0.38, 0.74, 0.91, 0.045)
      box(gold, x + side * 0.365, 0.52, -ridge, 0.045, 0.91, 0.73)
      for (const h of [0.62, 0.84]) {
        box(graphite, x, h, -ridge + side * 0.38, 0.75, 0.091, 0.05)
        box(graphite, x + side * 0.365, h, -ridge, 0.05, 0.091, 0.74)
      }
      for (const offset of [-0.29, 0.29]) {
        pipe(
          zinc,
          x + offset,
          0.26,
          -ridge + side * 0.401,
          0.045,
          0.024,
          0.045,
          halfPi
        )
      }
    }
  }

  // Riser, hose reel, shutoff wheel and a recessed extinguisher cabinet.
  const wheel = shape(new T.TorusGeometry(1, 0.079, 6, 20))
  for (let x = 12; x < width; x += 24) {
    for (const z of [0.04, -depth - 0.04]) {
      const side = z > 0 ? -1 : 1
      const riser = x + 0.67
      pipe(red, riser, 5.06, z, 0.127, 10.12, 0.127)
      for (const y of [0.4, 1.15, 1.67, 3.7, 7.1, 9.6]) {
        pipe(graphite, riser, y, z, 0.162, 0.078, 0.162)
      }
      pipe(zinc, riser, 1.35, z + side * 0.1, 0.049, 0.23, 0.049, halfPi)
      wheel(red, riser, 1.35, z + side * 0.23, 0.16, 0.16, 0.16)
      for (const rotation of [0.7, -0.87]) {
        box(
          red,
          riser,
          1.35,
          z + side * 0.23,
          0.016,
          0.307,
          0.019,
          0,
          0,
          rotation
        )
      }
      pipe(red, x + 1.26, 1.36, z, 0.052, 1.12, 0.052, 0, 0, halfPi)
      for (const offset of [-0.08, 0.08]) {
        pipe(red, x + 1.47, 1.36, z + side * offset, 0.7, 0.05, 0.7, halfPi)
      }
      pipe(graphite, x + 1.47, 1.36, z, 0.62, 0.13, 0.62, halfPi)
      pipe(white, x + 1.47, 1.36, z + side * 0.112, 0.27, 0.029, 0.27, halfPi)
      pipe(red, x + 1.47, 1.36, z + side * 0.136, 0.116, 0.026, 0.116, halfPi)
      box(red, x - 0.72, 1.21, z, 0.55, 1.04, 0.25)
      box(white, x - 0.72, 1.21, z + side * 0.13, 0.48, 0.97, 0.02)
      box(red, x - 0.72, 1.49, z + side * 0.15, 0.23, 0.078, 0.025)
      box(red, x - 0.72, 1.49, z + side * 0.15, 0.078, 0.23, 0.025)
      box(graphite, x - 0.55, 1.16, z + side * 0.16, 0.043, 0.17, 0.048)
    }
  }
}

function yard(
  { shape, box, pipe }: Details,
  asphalt: T.Material,
  walls: Obstacle[]
) {
  const pave = shape(new T.BoxGeometry(), asphalt)
  // Stop at the slab edge and the recessed truck apron. The access ramp
  // climbs from apron level to the gate on the south fence.
  function lot(west: number, east: number, north: number, south: number) {
    pave(
      0xffffff,
      (west + east) / 2,
      -0.12,
      (north + south) / 2,
      east - west,
      0.2,
      south - north
    )
  }
  lot(-36, -0.45, -northFence, 0.45)
  lot(width + 0.45, width + 36, -northFence, 0.45)
  lot(-0.45, width + 0.45, -northFence, -depth - 0.45)
  lot(-36, apronX, 0.45, 60)
  lot(width, width + 36, 0.45, 60)
  lot(apronX, width, 51, 60)
  const slope = -Math.atan2(1.18, 15)
  pave(
    0xffffff,
    (apronX + width) / 2,
    -0.71,
    43.5,
    width - apronX,
    0.2,
    Math.hypot(1.18, 15),
    slope
  )
  for (const x of [apronX, width]) {
    box(0x9f9b90, x, -0.58, 18.23, 0.2, 1.31, 35.56)
    box(gold, x, 0.76, 25.47, 0.061, 0.073, 50.05)
    box(gold, x, 1.13, 25.47, 0.061, 0.073, 50.05)
    for (let z = 1; z <= 51; z += 2) {
      pipe(gold, x, 0.57, z, 0.079, 1.2, 0.079)
    }
    // Exposed retaining curb along the ramp.
    const g = new T.BoxGeometry(0.2, 1.28, 15)
    const pos = g.getAttribute('position')
    for (let i = 0; i < pos.count; i++) {
      if (pos.getZ(i) > 0 && pos.getY(i) < 0) {
        pos.setY(i, 0.54)
      }
    }
    shape(g)(0x9f9b90, x, -0.56, 43.5, 1, 1, 1)
  }
  for (const bay of docks) {
    const x = bay.x + bay.width / 2
    for (const side of [-1, 1]) {
      box(white, x + side * 1.85, -1.194, 11, 0.12, 0.008, 20)
      box(gold, x + side * 1.85, -1.193, 21.1, 0.65, 0.01, 0.13)
    }
    for (let z = 24; z < 36; z += 3) {
      box(white, x, -1.194, z, 0.12, 0.008, 1.46)
    }
  }
  for (const z of [-17.45, -22.55]) {
    box(white, -18, -0.011, z, 34, 0.012, 0.14)
  }
  for (let x = -33; x < 0; x += 3) {
    box(gold, x, -0.011, -20, 1.45, 0.012, 0.14)
  }
  // Carry the entry drives through the fence to the perimeter roads.
  lot(-47, -36, -64, 76)
  lot(freightGate - 6, freightGate + 6, 60, 76)
  lot(-47, width + 58, 76, 85)
  for (let x = -45; x < width + 58; x += 6) {
    box(white, x, -0.01, 80.5, 2.6, 0.01, 0.13)
  }
  for (const x of [-34, width + 34]) {
    for (const z of [8 - northFence, -34, 3, 39]) {
      walls.push({ x, y: -z, width: 0.48, depth: 0.48 })
      pipe(zinc, x, 4.2, z, 0.16, 8.4, 0.16)
      pipe(graphite, x, 0.47, z, 0.48, 0.94, 0.48)
      for (const sign of [-1, 1]) {
        box(zinc, x, 8.32, z + sign * 0.39, 0.095, 0.09, 0.8)
        box(graphite, x, 8.35, z + sign * 0.81, 0.58, 0.12, 0.73)
        box(white, x, 8.28, z + sign * 0.81, 0.5, 0.035, 0.6)
      }
    }
  }
}

function plaque(
  items: Details,
  sign: CanvasRenderingContext2D,
  x: number,
  y: number,
  z: number,
  w: number,
  rotation: number
) {
  const map = new T.CanvasTexture(sign.canvas)
  map.colorSpace = T.SRGBColorSpace
  map.anisotropy = 4
  const surface = items.shape(
    new T.PlaneGeometry(),
    new T.MeshLambertMaterial({ map })
  )
  surface(
    0xffffff,
    x,
    y,
    z,
    w,
    (w * sign.canvas.height) / sign.canvas.width,
    1,
    0,
    rotation
  )
}

function arrival(items: Details, walls: Obstacle[], random: () => number) {
  const { box, pipe, shape } = items
  const crown = shape(new T.IcosahedronGeometry(1, 1))
  const timber = 0xbd7952
  const lawn = 0x78a565
  const leaf = [0x4b7953, 0x668b44, 0x84ab4c, 0x357259]
  const block = (x: number, y: number, width: number, depth: number) =>
    walls.push({ x, y, width, depth })
  function tree(x: number, y: number) {
    const h = 3.4 + random() * 2
    pipe(0x7a5439, x, h / 2, -y, 0.3, h, 0.3)
    block(x, y, 0.3, 0.3)
    for (let i = 0; i < 6; i++) {
      const a = i * 1.26,
        r = i === 5 ? 0 : 1.25
      crown(
        leaf[i % 4],
        x + Math.cos(a) * r,
        h + (i === 5 ? 1 : 0.5 * random()),
        -y + Math.sin(a) * r,
        1.4,
        1.4 + random(),
        1.5,
        0,
        a
      )
    }
  }
  // Keep open paths from each bank of stalls to the canopy.
  for (const y of [29, 47]) {
    for (let i = 0; i <= 4; i++) {
      box(white, -26, -0.011, -y - i * 3, 6, 0.01, 0.11)
      if (i < 4) {
        box(0xcacbc0, -23.9, 0.06, -y - i * 3 - 1.5, 0.21, 0.16, 1.8)
        block(-23.9, y + i * 3 + 1.5, 0.21, 1.8)
      }
    }
  }
  box(0xb6b4a5, -11.7, -0.007, -44, 22.5, 0.016, 4.7)
  box(0xb6b4a5, -21.95, -0.007, -35.3, 2.1, 0.016, 12.7)
  box(0xb6b4a5, -21.95, -0.007, -52.7, 2.1, 0.016, 12.7)
  for (let x = -35; x < -23; x++) {
    box(white, x, -0.01, -44, 0.51, 0.01, 3.2)
  }
  for (let x = -21; x < -1; x += 2.5) {
    box(0x978f85, x, 0.003, -44, 0.023, 0.004, 4.7)
  }
  for (const [y, spanY] of [
    [34, 10],
    [55, 6],
  ]) {
    box(lawn, -12, -0.005, -y, 16, 0.024, spanY)
    for (const x of [-18, -12, -6]) {
      tree(x, y)
    }
    for (let i = 0; i < 36; i++) {
      const x = -19.5 + 15 * random(),
        z = -y + 2 * random() - 1
      crown(leaf[i % 4], x, 0.1, z, 0.65, 0.24 + random() * 0.39, 0.55)
      crown(i % 2 ? 0xf8c541 : 0xe69178, x, 0.48, z, 0.12, 0.12, 0.11)
    }
  }
  for (const [x, y, w, d] of [
    [width / 2, depth + 20, width + 60, 17],
    [width + 23, 4, 20, depth + 57],
    [-20, -25, 23, 51],
  ]) {
    box(lawn, x, -0.005, -y, w, 0.022, d)
    const n = Math.floor(Math.max(w, d) / 9)
    for (let i = 0; i < n; i++) {
      tree(
        x + w * (w > d ? (i + 0.5) / n - 0.5 : 0.25 * random() - 0.125),
        y + d * (w > d ? 0.25 * random() - 0.125 : (i + 0.5) / n - 0.5)
      )
    }
  }

  for (const x of [-16, -12]) {
    for (const dx of [-0.86, 0.86]) {
      box(graphite, x + dx, 0.24, -39.55, 0.1, 0.48, 0.51)
      box(graphite, x + dx, 0.61, -39.25, 0.09, 0.69, 0.07)
    }
    for (let i = 0; i < 4; i++) {
      box(timber, x, 0.48, -39.39 - i * 0.12, 2.3, 0.06, 0.11)
      box(timber, x, 0.64 + i * 0.11, -39.31, 2.3, 0.064, 0.09)
    }
    block(x, 39.55, 2.3, 0.65)
  }
  const arch = shape(new T.TorusGeometry(0.45, 0.035, 6, 20, Math.PI))
  for (let x = -10; x <= -6; x++) {
    for (const y of [49, 49.9]) {
      pipe(zinc, x, 0.24, -y, 0.07, 0.48, 0.07)
    }
    arch(zinc, x, 0.48, -49.45, 1, 1, 1, 0, halfPi)
    block(x, 49.45, 0.08, 0.97)
  }
  // A commuter's bike gives the entrance scale.
  const tire = shape(new T.TorusGeometry(0.327, 0.028, 6, 28))
  const bikeX = -9.78
  for (const z of [-50, -48.9]) {
    tire(graphite, bikeX, 0.347, z, 1, 1, 1, 0, halfPi)
    tire(zinc, bikeX, 0.347, z, 0.897, 0.897, 0.897, 0, halfPi)
    for (let i = 0; i < 9; i++) {
      pipe(zinc, bikeX, 0.347, z, 0.007, 0.64, 0.007, (i * Math.PI) / 9)
    }
    pipe(graphite, bikeX, 0.347, z, 0.085, 0.13, 0.085, 0, 0, halfPi)
  }
  for (const [z0, h0, z1, h1] of [
    [-48.9, 0.347, -49.23, 0.82],
    [-48.9, 0.347, -49.35, 0.29],
    [-49.35, 0.29, -49.23, 0.85],
    [-49.23, 0.82, -49.86, 0.82],
    [-49.35, 0.29, -49.86, 0.82],
    [-50, 0.347, -49.86, 0.82],
    [-49.86, 0.82, -49.8, 1.08],
    [-49.23, 0.82, -49.2, 0.974],
  ]) {
    pipe(
      gold,
      bikeX,
      (h0 + h1) / 2,
      (z0 + z1) / 2,
      0.046,
      Math.hypot(h1 - h0, z1 - z0),
      0.046,
      Math.atan2(z1 - z0, h1 - h0)
    )
  }
  box(graphite, bikeX, 0.98, -49.22, 0.169, 0.053, 0.29)
  pipe(graphite, bikeX, 1.08, -49.8, 0.041, 0.55, 0.041, 0, 0, halfPi)
  pipe(graphite, bikeX, 0.29, -49.35, 0.21, 0.085, 0.21, 0, 0, halfPi)
  block(bikeX, 49.45, 0.29, 1.82)

  // A deep blue canopy marks reception, visible from the pedestrian gate.
  box(navy, -2.39, 3.46, -44, 4, 0.38, 5.4)
  box(gold, -2.39, 3.29, -44, 4.03, 0.063, 5.43)
  for (const y of [41.55, 46.45]) {
    pipe(navy, -4, 1.65, -y, 0.17, 3.3, 0.17)
    pipe(zinc, -4, 0.16, -y, 0.24, 0.32, 0.24)
    block(-4, y, 0.24, 0.24)
    box(white, -2.5, 3.23, -y, 1.6, 0.05, 0.18)
  }
  box(navy, -4, 1.64, -41.55, 0.13, 0.51, 1.83)
  block(-4, 41.55, 0.13, 1.83)
  plaque(
    items,
    factorySign('↑', 'Office', undefined, 'FOLLOW THE GREEN PATH'),
    -4.074,
    1.65,
    -41.55,
    1.8,
    -halfPi
  )
  plaque(
    items,
    factorySign('01', 'Visitors', undefined, 'WAREHOUSE  /  WEST'),
    -4.408,
    3.67,
    -44,
    3.65,
    -halfPi
  )
  box(navy, -4.35, 3.67, -44, 0.09, 0.96, 3.72)
  plaque(
    items,
    factorySign('02', 'Freight', undefined, 'VEHICLES  /  WEST'),
    -0.49,
    6.08,
    -20,
    4.8,
    -halfPi
  )
  // The gate posts stay clear of the vehicle sweep, even on a one-dock site.
  for (const side of [-1, 1]) {
    const x = freightGate + 6 * side
    box(navy, x, 2, 59.6, 0.43, 4, 0.7)
    box(white, x, 4.15, 59.6, 0.42, 0.24, 0.63)
    box(gold, x, 1.2, 59.6, 0.44, 0.21, 0.72)
    block(x, -59.6, 0.44, 0.72)
  }
  box(navy, freightGate - 8, 3.2, 59.6, 4, 1, 0.16)
  box(navy, freightGate - 10, 1.8, 59.6, 0.16, 3.6, 0.16)
  plaque(
    items,
    factorySign('→', 'Truck court', undefined, 'DELIVERIES  /  SOUTH'),
    freightGate - 8,
    3.2,
    59.694,
    4,
    0
  )
  plaque(
    items,
    factorySign('←', 'Truck exit', undefined, 'SOUTH GATE'),
    freightGate - 8,
    3.2,
    59.506,
    4,
    Math.PI
  )
  for (let x = freightGate - 5; x < freightGate + 5; x += 1.5) {
    box(white, x, -0.009, 54, 0.63, 0.012, 2.55)
  }
}

function fence({ shape, box, pipe }: Details) {
  const wire = paint(128)
  wire.strokeStyle = '#fff'
  wire.lineWidth = 4
  wire.moveTo(0, 0)
  wire.lineTo(128, 128)
  wire.moveTo(0, 128)
  wire.lineTo(128, 0)
  wire.stroke()
  const map = new T.CanvasTexture(wire.canvas)
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.repeat.set(24, 12)
  const mesh = shape(
    new T.PlaneGeometry(),
    new T.MeshBasicMaterial({
      map,
      transparent: true,
      depthWrite: false,
      side: T.DoubleSide,
      forceSinglePass: true,
    })
  )
  function run(x: number, z: number, count: number, side = false) {
    const dx = side ? 0 : 3
    const dz = side ? 3 : 0
    box(
      zinc,
      x + (dx * count) / 2,
      2.22,
      z + (dz * count) / 2,
      0.055 + dx * count,
      0.055,
      0.055 + dz * count
    )
    for (let i = 0; i <= count; i++) {
      pipe(zinc, x + dx * i, 1.15, z + dz * i, 0.074, 2.3, 0.074)
      if (i < count) {
        mesh(
          graphite,
          x + dx * (i + 0.5),
          1.16,
          z + dz * (i + 0.5),
          3,
          2.13,
          1,
          0,
          side ? halfPi : 0
        )
      }
    }
  }
  run(-36, -northFence, (width + 72) / 3)
  run(-36, 60, (freightGate + 30) / 3)
  run(freightGate + 6, 60, (width + 30 - freightGate) / 3)
  run(width + 36, -northFence, (northFence + 60) / 3, true)
  run(-36, -northFence, (northFence - 48) / 3, true)
  run(-36, -39, 4, true)
  run(-36, -15, 25, true)
}

// The tree line stays outside the fence. Crossed, cutout boughs give it a
// varied silhouette without adding geometry for each branch.
function conifer(random: () => number) {
  const needles = paint(256, 512)
  needles.fillStyle = '#443936'
  needles.fillRect(126, 10, 4, 502)
  needles.lineCap = 'round'
  for (let y = 445; y >= 12; y -= 3) {
    for (const side of [-1, 1]) {
      const radius = (0.65 + random() * 0.35) * (y / 480) ** 0.72 * 104
      const drop = 5 + radius * (random() * 0.57 - 0.1)
      const tone = Math.round((145 + 110 * random()) * (1 - 0.0012 * y))
      needles.strokeStyle = `rgb(${tone},${tone},${tone})`
      needles.lineWidth = 2 + random() * 3
      needles.beginPath()
      needles.moveTo(128, y)
      needles.lineTo(128 + side * radius, y + drop)
      for (let i = 0; i < 24; i++) {
        const t = random()
        const x = 128 + t * radius * side
        const h = y + t * drop
        needles.moveTo(x, h)
        needles.lineTo(
          x + side * (1 - t + 0.22) * radius * 0.34,
          h - 15 + random() * 26
        )
      }
      needles.stroke()
    }
  }
  return new T.MeshBasicMaterial({
    map: new T.CanvasTexture(needles.canvas),
    side: T.DoubleSide,
    alphaTest: 0.39,
    alphaToCoverage: true,
  })
}

function landscape({ box, pipe, shape }: Details, random: () => number) {
  const center = width / 2
  const rear = -northFence
  box(0x617850, center, -2.27, -20, width + 255, 0.35, 330)
  // A reservoir beyond the rear meadow, with a ragged bank of firs.
  box(0x4595a1, center, -0.49, rear - 28, width + 130, 0.22, 55)
  for (let i = 0; i < 95; i++) {
    box(
      0x8ac4ca,
      center + (random() - 0.5) * (width + 70),
      -0.371,
      rear - 3 - random() * 43,
      random() * 5 + 0.35,
      0.012,
      0.09 + random() * 0.14
    )
  }
  const bank = shape(new T.IcosahedronGeometry(1, 2), new T.MeshBasicMaterial())
  const tree = shape(new T.PlaneGeometry(), conifer(random))
  for (let x = -54; x < width + 55; x += 4) {
    bank(
      0x496451,
      x,
      -0.5,
      rear - 51 + Math.sin(x / 7) * 1.8,
      6,
      1 + random() * 2,
      4 + random() * 6
    )
    const h = 4 + random() * 11
    for (const yaw of [0, halfPi]) {
      tree(
        x % 3 === 0 ? 0x316f51 : 0x417853,
        x,
        h * 0.5 + 0.3,
        rear - 49,
        h * 0.41,
        h,
        1,
        0,
        yaw
      )
    }
  }
  for (let i = 0; i < 90; i++) {
    const t = (2 * Math.PI * i) / 90
    const x = center + Math.sin(t) * (center + 98)
    const z = -23 + Math.cos(t) * 144
    bank(
      0x8aa5b6,
      x,
      -8,
      z,
      19 + random() * 26,
      13 + random() * 9,
      23 + random() * 21
    )
  }
  for (let i = 0; i < 540; i++) {
    const side = random() > 0.5 ? 1 : -1
    const edge = random() > 0.5
    const x =
      center +
      (edge
        ? side * (center + 51 + random() * 15)
        : (width + 120) * (random() - 0.5))
    const z = edge
      ? 225 * random() - 135
      : side === 1
        ? 88 + random() * 10
        : rear - 46 - random() * 19
    if (x < 0 && z > -57 && z < 2) {
      continue
    }
    const h = 7 + random() * 13
    const green = [0x466e61, 0x5c754f, 0x587963, 0x757e45][i % 4]
    for (const yaw of [i, i + halfPi]) {
      tree(green, x, h * 0.5 - 2, z, h * (0.34 + random() * 0.18), h, 1, 0, yaw)
    }
  }
  // Distant plant on the other side of the access road.
  box(0xb1b7b6, -62, 3, -28, 24, 10, 58)
  box(navy, -62, 8, -28, 24.3, 0.55, 58.3)
  for (let z = -52; z < -1; z += 4) {
    box(0x486074, -49.95, 6.22, z, 0.2, 1.37, 3.8)
  }
  for (const z of [-8, -15, -22]) {
    pipe(white, -59, 9, z, 5.8, 22, 5.8)
    for (const h of [18, 19.2]) {
      pipe(navy, -59, h, z, 5.9, 0.41, 5.9)
    }
  }
}

function daylight(scene: T.Scene, renderer: T.WebGLRenderer) {
  scene.background = new T.Color(0xb5dbf2)
  scene.fog = new T.FogExp2(0xc8d8e2, 0.0055)
  const sky = new T.SphereGeometry(220, 40, 32)
  const colors = []
  const vertices = sky.getAttribute('position')
  for (let i = 0; i < vertices.count; i++) {
    const h = T.MathUtils.clamp(vertices.getY(i) / 220, 0, 1)
    const c = new T.Color(0xe5edf0).lerp(new T.Color(0x437dab), Math.sqrt(h))
    colors.push(c.r, c.g, c.b)
  }
  sky.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  const dome = new T.Mesh(
    sky,
    new T.MeshBasicMaterial({
      vertexColors: true,
      side: T.BackSide,
      fog: false,
      toneMapped: false,
      depthWrite: false,
    })
  )
  dome.position.set(width / 2, 0, -ridge)
  dome.renderOrder = -1
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFShadowMap
  renderer.shadowMap.autoUpdate = false
  renderer.shadowMap.needsUpdate = true
  const sun = new T.DirectionalLight(0xffeac1, 6.75)
  sun.position.set(width / 2 - 87, 55, 41 - ridge)
  sun.target.position.set(width / 2, 0, -ridge)
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  Object.assign(sun.shadow.camera, {
    left: -Math.max(74, width / 2),
    right: Math.max(74, width / 2),
    top: Math.max(60, width * 0.41),
    bottom: -Math.max(60, width * 0.41),
    near: 1,
    far: 265,
  })
  sun.shadow.camera.updateProjectionMatrix()
  sun.shadow.normalBias = 0.042
  sun.shadow.bias = -0.00013
  sun.shadow.radius = 1.6
  const fill = new T.HemisphereLight(0xd8eaff, 0xb9b6af, 1.64)
  const bounce = new T.DirectionalLight(0xfdf5e6, 1.03)
  bounce.position.set(2, 6, -4)
  scene.add(fill, bounce, sun, sun.target)
  return dome
}

// Send the same movable footprints to collision detection and floor shading.
// The slab shader already shades the walls. Skip individual bolts and plates.
function contactShadows(site: T.Group, walls: Obstacle[]) {
  const feet = walls.filter(
    ({ x, y, width, depth }) =>
      x >= 0.5 &&
      x <= layout.width - 0.5 &&
      y >= 0.5 &&
      y <= layout.depth - 0.5 &&
      Math.min(width, depth) > 0.1 &&
      Math.max(width, depth) < 6
  )
  const texture = paint(128)
  texture.fillStyle = '#0b1420'
  texture.shadowColor = '#0b1420'
  texture.shadowBlur = 19
  texture.fillRect(30, 30, 68, 68)
  texture.globalAlpha = 0.75
  texture.shadowBlur = 7
  texture.fillRect(31, 31, 66, 66)
  const spots = batch(site)
  const spot = spots.shape(
    new T.PlaneGeometry(),
    new T.MeshBasicMaterial({
      map: new T.CanvasTexture(texture.canvas),
      transparent: true,
      opacity: 0.76,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    })
  )
  for (const { x, y, width, depth } of feet) {
    spot(0xffffff, x, 0.008, -y, width * 1.87, depth * 1.87, 1, -halfPi)
  }
  spots.flush()
}

export function environment(scene: T.Scene, renderer: T.WebGLRenderer) {
  const random = randomSource()
  const materials = finishes(random)
  const site = new T.Group()
  site.add(daylight(scene, renderer))
  scene.add(site)
  const cutaway = overhead(site)
  const items = batch(site)
  interior(items)
  const walls: Obstacle[] = []
  yard(items, materials.asphalt, walls)
  arrival(items, walls, random)
  fence(items)
  landscape(items, random)
  items.flush()
  return {
    materials,
    site,
    walls,
    cutaway,
    contactShadows: (walls: Obstacle[]) => contactShadows(site, walls),
  }
}
