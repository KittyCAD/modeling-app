import type { BenchDisplay } from '@src/lib/playground/workshopProject'
import * as T from 'three'

const ink = '#edfbff'
const line = '#84dcef'
const brass = '#ffd58b'
const navy = '#092538'

function draw(
  c: CanvasRenderingContext2D,
  project: BenchDisplay,
  size?: T.Vector3
) {
  function text(
    label: string,
    x: number,
    y: number,
    size: number,
    color = ink,
    width = 1400
  ) {
    c.fillStyle = color
    c.font = `bold ${size}px "Segoe UI",sans-serif`
    c.fillText(label, x, y, width)
  }
  function stroke(d: string, color = ink, width = 4) {
    c.strokeStyle = color
    c.lineWidth = width
    c.stroke(new Path2D(d))
  }
  function box(
    x: number,
    y: number,
    w: number,
    h: number,
    r: number,
    color = ink
  ) {
    c.beginPath()
    c.roundRect(x, y, w, h, r)
    c.strokeStyle = color
    c.lineWidth = 4
    c.stroke()
  }
  const wash = c.createRadialGradient(440, 440, 0, 440, 440, 870)
  wash.addColorStop(0, '#165575')
  wash.addColorStop(1, navy)
  c.fillStyle = wash
  c.fillRect(0, 0, 1600, 900)
  for (let i = 0; i <= 1600; i += 40) {
    stroke(`M${i} 0v900 M0 ${i}h1600`, i % 200 ? '#73dbff19' : '#73dbff33', 2)
  }
  // The project and units share a title block with the drawing.
  c.fillStyle = navy
  c.fillRect(25, 25, 1550, 106)
  c.fillRect(25, 783, 1550, 92)
  box(25, 25, 1550, 850, 1, line)
  stroke('M25 131H1575 M25 783H1575 M1400 25V131', line, 3)
  c.fillStyle = brass
  c.fillRect(24, 24, 177, 109)
  text('KCL', 56, 101, 60, navy)
  text(project.title, 238, 99, 62, ink, 1120)
  text(size || project.demo ? 'MM' : 'CAD', 1438, 98, 50, brass, 105)
  if (!project.demo) {
    if (size) {
      stroke('M890 131V783 M890 348H1575 M890 565H1575', '#62aaba', 3)
      for (const x of [85, 828]) {
        for (const y of [192, 724]) {
          stroke(`M${x - 17} ${y}h34 m-17 -17v34`, line, 4)
        }
      }
      for (const [i, [label, value]] of (
        [
          ['WIDTH', size.x],
          ['DEPTH', size.z],
          ['HEIGHT', size.y],
        ] as const
      ).entries()) {
        const y = 212 + 217 * i
        text(label, 957, y, 45, line)
        c.save()
        c.translate(1458, y + 31)
        c.rotate([0, -Math.PI / 4, -Math.PI / 2][i])
        stroke(
          'M-66 -26V26 M66 -26V26 M-66 0H66 M-45 -14L-66 0 -45 14 M45 -14L66 0 45 14',
          brass,
          5
        )
        c.restore()
        text(
          String(Number((value * 1000).toFixed(3))),
          952,
          y + 92,
          90,
          ink,
          400
        )
      }
    } else {
      text(project.file || 'KCL', 110, 454, 84, ink, 1350)
      text('PROJECT DRAWING', 110, 550, 44, line)
    }
    if (size) text(project.file, 63, 846, 46, ink, 778)
    c.fillStyle = line
    for (let i = 0; i <= 40; i++) {
      c.fillRect(890 + 16 * i, 875, 4, i % 5 ? -19 : -43)
    }
    return
  }
  // Plan view of the 64.5 × 81.6 mm case, drawn at 6 px/mm.
  box(222, 232, 387, 489.6, 36)
  box(237, 247, 357, 459.6, 21, line)
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 3; col++) {
      const x = 415.5 + (col - 1) * 114.3,
        y = 476.8 + (row - 1.5) * 114.3
      if (!row && !col) {
        for (const r of [49, 39]) {
          c.beginPath()
          c.arc(x, y, r, 0, Math.PI * 2)
          c.strokeStyle = brass
          c.stroke()
        }
        stroke(`M${x + 20} ${y}h17`, brass)
      } else {
        box(x - 54, y - 54, 108, 108, 9)
        box(x - 38, y - 38, 76, 76, 11, line)
      }
    }
  }
  stroke(
    'M222 221V166 M609 221V166 M222 186H333 M609 186H492 M211 197l22 -22 M598 197l22 -22 M208 232H85 M208 722H85 M105 232V397 M105 722V554 M94 243l22 -22 M94 733l22 -22',
    brass,
    3
  )
  text('64.5', 356, 201, 48, brass)
  c.save()
  c.translate(119, 533)
  c.rotate(-Math.PI / 2)
  text('81.6', 0, 0, 48, brass)
  c.restore()
  // Exploded switch stack. Leaders follow the part order in main.kcl.
  c.save()
  c.translate(935, 232)
  function layer(y: number, w: number, h: number, color: string) {
    c.save()
    c.translate(0, y)
    c.scale(w, w)
    c.fillStyle = navy
    const path = 'M-142 0L-20 -48L142 -10L19 41Z'
    c.fill(new Path2D(path))
    stroke(path, color)
    stroke('M-142 0v' + h + 'l161 41 123 -51v-' + h + ' M19 41v' + h, color)
    c.restore()
  }
  c.setLineDash([14, 10])
  stroke('M-97 45V410 M107 49V428', line, 2)
  c.setLineDash([])
  layer(0, 0.72, 14, ink)
  stroke('M-102 9l-11 47 128 36 100 -42 -13 -50 M14 39l1 53')
  layer(141, 0.33, 44, brass)
  layer(180, 0.65, 53, ink)
  layer(292, 1, 12, line)
  layer(399, 1, 14, ink)
  stroke('M-30 442v26 M38 454v26', brass)
  c.restore()
  for (const [i, label] of [
    'KEYCAP',
    'MX SWITCH',
    'PLATE',
    'PCB   1.6',
  ].entries()) {
    const y = [249, 416, 523, 628][i]
    stroke(`M1096 ${y}h78`, brass, 3)
    text(label, 1202, y + 14, 44, i === 1 ? brass : ink)
  }
  text('19.05 PITCH', 270, 845, 41)
  text('SWITCH ASSEMBLY', 960, 845, 41)
}

export function addBlueprint(scene: T.Scene, renderer?: T.WebGLRenderer) {
  const sheet = document.createElement('canvas')
  sheet.width = 1600
  sheet.height = 900
  const c = sheet.getContext('2d')
  const map = new T.CanvasTexture(sheet)
  map.colorSpace = T.SRGBColorSpace
  map.anisotropy = 4
  const material = new T.MeshBasicMaterial({ map, toneMapped: false })
  const face = new T.Mesh(new T.PlaneGeometry(1.56, 0.8775), material)
  face.position.set(5.5, 2.056, -5.582)
  scene.add(face)
  // Print face normals once per export. Neighboring normals give the drawing
  // crisp visible edges without tracing every triangle in a large CAD model.
  const print = new T.WebGLRenderTarget(800, 640)
  const normals = new T.MeshNormalMaterial({ side: T.DoubleSide })
  const proof = new T.Mesh(
    new T.PlaneGeometry(0.78, 0.624),
    new T.ShaderMaterial({
      uniforms: { relief: { value: print.texture } },
      vertexShader: `
        varying vec2 paper;
        void main() {
          paper = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
        }
      `,
      fragmentShader: `
        uniform sampler2D relief;
        varying vec2 paper;
        void main() {
          vec2 stepUV = clamp(fwidth(paper) * 0.4, vec2(0.0015), vec2(0.006));
          vec4 center = texture2D(relief, paper);
          vec4 across = texture2D(relief, paper - vec2(stepUV.x, 0.))
                      - texture2D(relief, paper + vec2(stepUV.x, 0.));
          vec4 down = texture2D(relief, paper - vec2(0., stepUV.y))
                    - texture2D(relief, paper + vec2(0., stepUV.y));
          float edge = smoothstep(0.08, 0.4, max(length(across), length(down)));
          float shade = dot(2. * center.rgb - 1., vec3(-0.4, 0.8, 0.35));
          vec3 blue = mix(vec3(0.01, 0.08, 0.16), vec3(0.06, 0.48, 0.65), max(0., shade));
          gl_FragColor = vec4(mix(blue, vec3(0.8, 1., 1.), edge), max(center.a, edge));
          #include <colorspace_fragment>
        }
      `,
      transparent: true,
      depthWrite: false,
    })
  )
  proof.position.set(5.16, 2.056, -5.579)
  scene.add(proof)
  function update(project: BenchDisplay, geometry?: T.BufferGeometry) {
    const bounds = geometry?.boundingBox
    const size = bounds?.getSize(new T.Vector3())
    if (c) {
      draw(c, project, size)
      map.needsUpdate = true
    }
    proof.visible = false
    if (!renderer || !geometry || !bounds || !size?.length()) return
    const illustration = new T.Scene()
    const mesh = new T.Mesh(geometry, normals)
    mesh.scale.setScalar(2 / size.length())
    bounds.getCenter(mesh.position).multiplyScalar(-mesh.scale.x)
    illustration.add(mesh)
    const camera = new T.OrthographicCamera(-1.25, 1.25, 1, -1, 0.1, 10)
    camera.position.set(-1.5, 2.4, 2)
    camera.lookAt(0, 0, 0)
    const previous = renderer.getRenderTarget()
    const alpha = renderer.getClearAlpha()
    try {
      renderer.setRenderTarget(print)
      renderer.setClearAlpha(0)
      renderer.render(illustration, camera)
      proof.visible = true
    } finally {
      renderer.setRenderTarget(previous)
      renderer.setClearAlpha(alpha)
    }
  }
  return {
    update,
    dispose() {
      normals.dispose()
      print.dispose()
      map.dispose()
    },
  }
}
