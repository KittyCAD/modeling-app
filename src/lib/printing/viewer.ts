import { type Placement, rotation } from '@src/lib/printing/orientation'
import { cutter } from '@src/lib/printing/print'
import type { Position } from '@src/lib/printing/slicing'
import { features, type Paths, stride } from '@src/lib/printing/toolpaths'
import {
  BoxGeometry,
  BufferGeometry,
  Color,
  DirectionalLight,
  Float32BufferAttribute,
  HemisphereLight,
  InstancedBufferGeometry,
  InstancedInterleavedBuffer,
  InstancedMesh,
  InterleavedBufferAttribute,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  OrthographicCamera,
  PCFShadowMap,
  Scene,
  ShaderMaterial,
  Vector3,
  WebGLRenderer,
} from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js'

export type View = 'fit' | 'top' | 'bed'
type Piece = {
  stl: Uint8Array
  size: number[]
  placement?: Placement & { positions: Position[] }
}
export type Display = Piece & {
  paths?: Paths
  additional?: Piece[]
  bed: number
}

// One instanced, shaded bead per deposited segment, in millimetres. A draw
// count and a uniform handle layer scrubbing without re-uploading the plate.
function beads(paths: Paths) {
  const geometry = new InstancedBufferGeometry()
  const box = new BoxGeometry()
  geometry.setIndex(box.index)
  geometry.setAttribute('position', box.attributes.position)
  geometry.setAttribute('normal', box.attributes.normal)
  box.dispose()
  const data = new InstancedInterleavedBuffer(paths.segments, stride)
  geometry.setAttribute('ends', new InterleavedBufferAttribute(data, 4, 0))
  geometry.setAttribute('profile', new InterleavedBufferAttribute(data, 4, 4))
  geometry.instanceCount = paths.segments.length / stride
  const material = new ShaderMaterial({
    uniforms: {
      first: { value: 0 },
      colors: { value: features.map((f) => new Color(f.color)) },
      hidden: { value: features.map(() => 0) },
    },
    vertexShader: `
      attribute vec4 ends;
      attribute vec4 profile;
      uniform int first;
      uniform vec3 colors[6];
      uniform float hidden[6];
      varying vec3 tint;
      varying float crossSection;
      void main(){
        int kind=int(profile.w);
        if (gl_InstanceID < first || hidden[kind] > .5) {
          gl_Position=vec4(2.,2.,2.,1.);
          return;
        }
        vec2 d=normalize(ends.zw-ends.xy);
        vec2 n=vec2(-d.y,d.x);
        vec2 xy=mix(ends.xy,ends.zw,position.x+.5)
          +profile.y*(n*position.y+d*position.x*.7);
        float z=profile.x+(position.z-.5)*profile.z;
        vec3 N=vec3(d*normal.x+n*normal.y,normal.z);
        vec3 light=normalize(vec3(-.35,-.48,1.));
        tint=colors[kind]*(.48+.65*max(dot(N,light),0.));
        crossSection=2.*(normal.z==0.?position.z:position.y);
        gl_Position=projectionMatrix*modelViewMatrix*vec4(xy,z,1.);
      }
    `,
    fragmentShader: `
      varying vec3 tint;
      varying float crossSection;
      void main(){
        // Multisample interpolation can put a pixel center outside a thin tube.
        float edge=pow(min(abs(crossSection),1.),4.);
        float detail=1.-smoothstep(.35,1.5,fwidth(crossSection));
        gl_FragColor=vec4(tint*(1.-.26*mix(.2,edge,detail)),1.);
        #include <colorspace_fragment>
      }
    `,
  })
  const mesh = new Mesh(geometry, material)
  mesh.frustumCulled = false
  return mesh
}

function buildPlate(size: number) {
  const plate = new Mesh(
    new BoxGeometry(size, size, 2),
    new MeshStandardMaterial({ color: 0x303943, roughness: 1 })
  )
  plate.position.set(size / 2, size / 2, -1.08)
  plate.receiveShadow = true
  const points: number[] = []
  const colors: number[] = []
  for (let i = 0; i <= size; i += 10) {
    const color = new Color(i % 50 === 0 ? 0x536171 : 0x424e5c)
    points.push(i, 0, 0, i, size, 0, 0, i, 0, size, i, 0)
    for (let j = 0; j < 4; j++) colors.push(color.r, color.g, color.b)
  }
  // Hatched keep-out for the front-left Bambu cutter, in bed coordinates.
  const caution = new Color(0xe4965c)
  for (let offset = 2; offset < cutter.x + cutter.y; offset += 3) {
    const start = Math.max(0, offset - cutter.y)
    const end = Math.min(cutter.x, offset)
    points.push(start, offset - start, 0.01, end, offset - end, 0.01)
    for (let j = 0; j < 2; j++) colors.push(caution.r, caution.g, caution.b)
  }
  const grid = new BufferGeometry()
  grid.setAttribute('position', new Float32BufferAttribute(points, 3))
  grid.setAttribute('color', new Float32BufferAttribute(colors, 3))
  return [
    plate,
    new LineSegments(grid, new LineBasicMaterial({ vertexColors: true })),
  ] as const
}

function partMesh(
  stl: Uint8Array,
  size: number[],
  positions: Position[],
  placement?: Placement
) {
  const geo = new STLLoader().parse(new Uint8Array(stl).buffer)
  geo.computeVertexNormals()
  geo.center()
  if (placement) {
    const [a, b, c, d, e, f, g, h, i] = rotation(placement)
    geo.applyMatrix4(
      new Matrix4().set(a, b, c, 0, d, e, f, 0, g, h, i, 0, 0, 0, 0, 1)
    )
    const factor = placement.scale / 100
    geo.scale(factor, factor, factor)
  }
  const solid = new InstancedMesh(
    geo,
    new MeshStandardMaterial({
      color: 0xaad4ed,
      roughness: 0.58,
      metalness: 0.15,
    }),
    positions.length
  )
  for (const [index, p] of positions.entries())
    solid.setMatrixAt(
      index,
      new Matrix4().makeTranslation(p.x, p.y, size[2] / 2)
    )
  solid.castShadow = true
  solid.receiveShadow = true
  return solid
}

export function viewer(
  canvas: HTMLCanvasElement,
  { stl, size, paths, bed, placement, additional = [] }: Display,
  fail: () => void
) {
  const scene = new Scene()
  scene.background = new Color(0x20262e)
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 3000)
  camera.up.set(0, 0, 1)
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: false })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
  renderer.shadowMap.enabled = !paths
  renderer.shadowMap.type = PCFShadowMap
  const controls = new OrbitControls(camera, canvas)
  controls.minZoom = 0.2
  controls.maxZoom = 24
  controls.minPolarAngle = 0.001
  controls.maxPolarAngle = Math.PI / 2 - 0.015
  controls.screenSpacePanning = true
  const [base, grid] = buildPlate(bed)
  const print = paths ? beads(paths) : undefined
  const parts = [{ stl, size, placement }, ...additional].map((part) => ({
    ...part,
    positions: part.placement?.positions ?? [{ x: bed / 2, y: bed / 2 }],
  }))
  const subjects = print
    ? [print]
    : parts.map((p) => partMesh(p.stl, p.size, p.positions, p.placement))
  const corners = parts.flatMap((p) =>
    p.positions.map(({ x, y }) => ({
      left: x - p.size[0] / 2,
      right: x + p.size[0] / 2,
      front: y - p.size[1] / 2,
      back: y + p.size[1] / 2,
    }))
  )
  const [x0, y0, x1, y1] = paths?.bounds ?? [
    Math.min(...corners.map((c) => c.left)),
    Math.min(...corners.map((c) => c.front)),
    Math.max(...corners.map((c) => c.right)),
    Math.max(...corners.map((c) => c.back)),
  ]
  const height =
    paths?.layers.at(-1)?.z ?? Math.max(...parts.map((p) => p.size[2]))
  const center = new Vector3((x0 + x1) / 2, (y0 + y1) / 2, height * 0.46)
  const key = new DirectionalLight(0xfff6e7, 2.25)
  key.position.set(center.x - 120, center.y - 135, 235)
  key.target.position.copy(center)
  key.castShadow = !paths
  Object.assign(key.shadow.camera, {
    left: -bed * 0.7,
    right: bed * 0.7,
    bottom: -bed * 0.7,
    top: bed * 0.7,
    far: 900,
  })
  key.shadow.mapSize.set(1024, 1024)
  key.shadow.normalBias = 0.12
  key.shadow.bias = -0.00025
  const rim = new DirectionalLight(0xaccffd, 1.6)
  rim.position.set(50, 110, 70)
  scene.add(
    base,
    grid,
    ...subjects,
    key,
    key.target,
    rim,
    new HemisphereLight(0xf0faff, 0xb4c3d7, 1.12)
  )
  let frame = 0
  let disposed = false
  let fit: View = 'fit'
  function draw() {
    if (disposed || frame) return
    frame = requestAnimationFrame(() => {
      frame = 0
      try {
        renderer.render(scene, camera)
      } catch {
        fail()
      }
    })
  }
  function resize() {
    const width = canvas.clientWidth,
      h = canvas.clientHeight
    if (!width || !h) return
    const aspect = width / h
    renderer.setSize(width, h, false)
    const w = x1 - x0,
      d = y1 - y0
    const extent =
      fit === 'bed'
        ? bed * 1.52 * Math.max(1, 1 / aspect)
        : fit === 'top'
          ? Math.max(d, w / aspect) * 1.36
          : Math.max(
              0.54 * (d * 0.88 + w * 0.47) + height * 0.85,
              (w * 0.9 + d * 0.47) / aspect
            ) * 1.22
    camera.top = extent / 2
    camera.bottom = -camera.top
    camera.right = camera.top * aspect
    camera.left = -camera.right
    camera.updateProjectionMatrix()
    draw()
  }
  function reset(mode: View) {
    fit = mode
    camera.zoom = 1
    if (mode === 'bed') controls.target.set(bed / 2, bed / 2, height * 0.3)
    else controls.target.copy(center)
    camera.position
      .copy(controls.target)
      .add(
        mode === 'top' ? new Vector3(0, -1, 750) : new Vector3(290, -550, 390)
      )
    controls.update()
    resize()
  }
  function show(layer: number, only: boolean, hidden: readonly number[]) {
    if (!paths || !print) return
    const selected = paths.layers[layer - 1]
    if (!selected) return
    print.geometry.instanceCount = selected.end
    print.material.uniforms.first.value = only
      ? (paths.layers[layer - 2]?.end ?? 0)
      : 0
    print.material.uniforms.hidden.value = features.map((_, i) =>
      Number(hidden.includes(i))
    )
    draw()
  }
  renderer.debug.onShaderError = fail
  canvas.addEventListener('webglcontextlost', fail)
  controls.addEventListener('change', draw)
  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  reset('fit')
  return {
    reset,
    show,
    dispose() {
      disposed = true
      observer.disconnect()
      cancelAnimationFrame(frame)
      controls.dispose()
      canvas.removeEventListener('webglcontextlost', fail)
      for (const item of [...subjects, grid, base]) {
        if (item instanceof InstancedMesh) item.dispose()
        item.geometry.dispose()
        item.material.dispose()
      }
      key.shadow.dispose()
      renderer.dispose()
    },
  }
}
