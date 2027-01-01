import { paper } from '@src/lib/workInstructions/gif'
import {
  arrangeLabels,
  drawLeaders,
  projectItem,
} from '@src/lib/workInstructions/leaders'
import {
  cameraDirection,
  type Item,
  type Options,
  phase,
} from '@src/lib/workInstructions/motion'
import { traceLines } from '@src/lib/workInstructions/trace'
import {
  BufferGeometry,
  Color,
  DepthTexture,
  DirectionalLight,
  DoubleSide,
  Float32BufferAttribute,
  HemisphereLight,
  Mesh,
  MeshNormalMaterial,
  MeshStandardMaterial,
  NearestFilter,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  Vector2,
  Vector3,
  WebGLRenderer,
  WebGLRenderTarget,
} from 'three'

// The first pass contains only the nearest surface at each pixel. Compare
// visible normals and depths in four directions for creases, outlines and
// occlusion edges, without drawing the triangulation of the curved faces.
const lines = `
  varying vec2 coords;
  uniform sampler2D surface;
  uniform sampler2D depthMap;
  uniform vec2 stepSize;
  uniform float threshold;
  uniform vec3 backgroundBlue;
  float border(vec2 a, vec2 b){
    float za=texture2D(depthMap,a).r, zb=texture2D(depthMap,b).r;
    vec3 na=texture2D(surface,a).rgb*2.-1.;
    vec3 nb=texture2D(surface,b).rgb*2.-1.;
    float crease=smoothstep(.25,.51,length(na-nb));
    float slope=min(9.,1./max(.07,min(abs(na.z),abs(nb.z))));
    float jump=smoothstep(1.3,2.8,abs(za-zb)/(threshold*slope));
    return max(crease,jump);
  }
  float lineAt(vec2 p) {
    vec2 x=vec2(stepSize.x,0.),y=vec2(0.,stepSize.y);
    return max(border(p-x,p+x),border(p-y,p+y));
  }
  void main(){
    vec2 d=stepSize*.5;
    float visible=.25*(lineAt(coords+d)+lineAt(coords-d)+lineAt(coords+vec2(d.x,-d.y))+lineAt(coords+vec2(-d.x,d.y)));
    gl_FragColor=vec4(mix(backgroundBlue,vec3(.941,.980,1.),pow(visible,.73)),1.);
  }
`
export function makeDrawing(
  canvas: HTMLCanvasElement,
  items: Item[],
  width: number,
  height: number
) {
  const output = canvas.getContext('2d', {
    alpha: false,
    willReadFrequently: true,
  })
  if (!output) {
    return
  }
  canvas.width = width
  canvas.height = height
  const renderer = new WebGLRenderer({
    antialias: true,
    alpha: false,
    preserveDrawingBuffer: true,
  })
  renderer.setSize(width, height, false)
  const view = new Scene()
  const normal = new MeshNormalMaterial({ side: DoubleSide })
  const target = new WebGLRenderTarget(width * 2, height * 2, {
    minFilter: NearestFilter,
    magFilter: NearestFilter,
    depthTexture: new DepthTexture(width * 2, height * 2),
  })
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.01, 10)
  const screen = new Scene()
  const ortho = new OrthographicCamera(-1, 1, 1, -1, 0, 1)
  const lineMaterial = new ShaderMaterial({
    uniforms: {
      surface: { value: target.texture },
      depthMap: { value: target.depthTexture },
      stepSize: { value: new Vector2(1 / (width * 2), 1 / (height * 2)) },
      threshold: { value: 0.001 },
      backgroundBlue: { value: new Vector3(...paper).multiplyScalar(1 / 255) },
    },
    vertexShader:
      'varying vec2 coords; void main(){coords=uv;gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader: lines,
    depthTest: false,
    depthWrite: false,
  })
  const quad = new PlaneGeometry(2, 2)
  screen.add(new Mesh(quad, lineMaterial))
  const sun = new DirectionalLight(0xfffdf7, 2.2)
  sun.position.set(-2, -4, 7)
  const rim = new DirectionalLight(0xe1edff, 1.45)
  rim.position.set(1, 4, 3)
  view.add(sun, rim, new HemisphereLight(0xffffff, 0x637396, 1.63))
  const bodies = items.map((item) => {
    const geometry = new BufferGeometry()
    geometry.setAttribute(
      'position',
      new Float32BufferAttribute(item.part.positions, 3)
    )
    geometry.computeVertexNormals()
    const colors = [
      0x6194ca, 0xe1eff5, 0x364f6a, 0x93b2d2, 0xdce7f2, 0xe1eff5, 0x364f6a,
      0x93b2d2, 0xbacabf, 0xdfb15d, 0xe65a36, 0xb3c6dc,
    ]
    const color = colors[(item.number - 1) % colors.length]
    const mesh = new Mesh(
      geometry,
      new MeshStandardMaterial({
        color,
        side: DoubleSide,
        metalness: 0.14,
        roughness: 0.45,
      })
    )
    view.add(mesh)
    return mesh
  })
  const shade = new Color(0xf6f9ff)
  let trace: ReturnType<typeof traceLines> | undefined
  let last = ''
  let labels: ReturnType<typeof arrangeLabels> = []
  function frame(options: Options) {
    const key = [
      options.spread,
      options.labels,
      options.view,
      options.yaw,
      options.pitch,
    ].join(':')
    if (key === last) {
      return
    }
    last = key
    trace = undefined
    const look = new Vector3(...cameraDirection(options)).normalize()
    const right = new Vector3()
      .crossVectors(new Vector3(0, 0, 1), look)
      .normalize()
    const up = new Vector3().crossVectors(look, right)
    const low = new Vector3(Infinity, Infinity, Infinity)
    const high = new Vector3(-Infinity, -Infinity, -Infinity)
    const p = new Vector3(),
      dot = new Vector3()
    for (const { part, move } of items) {
      const a = part.positions
      for (let i = 0; i < a.length; i += 3) {
        p.fromArray(a, i)
        for (let state = 0; state < 2; state++) {
          if (state) {
            p.addScaledVector(move, options.spread)
          }
          dot.set(p.dot(right), p.dot(up), p.dot(look))
          low.min(dot)
          high.max(dot)
        }
      }
    }
    const size = high.clone().sub(low)
    const scale = Math.min(
      (width * (options.labels ? 0.94 : 0.97)) / size.x,
      (height * (options.labels ? 0.9 : 0.96)) / size.y
    )
    const center = low.add(high).multiplyScalar(0.5)
    const focus = right
      .clone()
      .multiplyScalar(center.x)
      .addScaledVector(up, center.y)
      .addScaledVector(look, center.z)
    const depth = Math.max(0.1, size.length())
    camera.up.copy(up)
    camera.position.copy(focus).addScaledVector(look, depth * 2)
    camera.lookAt(focus)
    camera.near = depth * 0.5
    camera.far = depth * 3.5
    camera.top = height / (scale * 2)
    camera.right = width / (scale * 2)
    camera.bottom = -camera.top
    camera.left = -camera.right
    camera.updateProjectionMatrix()
    lineMaterial.uniforms.threshold.value =
      1 / (scale * (camera.far - camera.near))
    const origin = {
      x: width / 2 - center.x * scale,
      y: height / 2 + center.y * scale,
    }
    labels = options.labels
      ? arrangeLabels(
          items.map((item) =>
            projectItem(item, right, up, origin, scale, options.spread)
          ),
          width,
          height
        )
      : []
  }
  function render(options: Options, t: number) {
    frame(options)
    const state = phase(options.motion, t, items.length)
    const blueprint = options.style === 'Blueprint'
    for (let i = 0; i < bodies.length; i++) {
      bodies[i].position
        .copy(items[i].move)
        .multiplyScalar(options.spread * state.move(i))
    }
    const drawing = options.motion === 'Draw' && blueprint
    if (drawing && trace && output) {
      trace(output, state.draw)
      if (options.labels) {
        drawLeaders(output, labels, state.labels, true, true)
      }
      return
    }
    if (blueprint) {
      view.overrideMaterial = normal
      renderer.setRenderTarget(target)
      renderer.setClearColor(0x000000)
      renderer.render(view, camera)
      renderer.setRenderTarget(null)
      renderer.render(screen, ortho)
    } else {
      view.overrideMaterial = null
      renderer.setClearColor(shade)
      renderer.render(view, camera)
    }
    if (!output) {
      return
    }
    output.drawImage(renderer.domElement, 0, 0)
    if (drawing) {
      trace = traceLines(output.getImageData(0, 0, width, height))
      trace(output, state.draw)
    }
    if (!blueprint && state.draw < 1) {
      output.fillStyle = `rgba(246,249,255,${1 - state.draw})`
      output.fillRect(0, 0, width, height)
    }
    if (options.labels) {
      drawLeaders(
        output,
        labels,
        state.labels,
        blueprint,
        options.motion === 'Draw'
      )
    }
  }
  return {
    render,
    items,
    output,
    dispose() {
      for (const b of bodies) {
        b.geometry.dispose()
        b.material.dispose()
      }
      normal.dispose()
      target.depthTexture?.dispose()
      target.dispose()
      lineMaterial.dispose()
      quad.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
    },
  }
}
