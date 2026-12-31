import type { BenchDisplay } from '@src/lib/playground/workshopProject'
import * as T from 'three'

const ink = '#e4f4ed'
const line = '#70c9dd'
const brass = '#fcce75'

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
    c.font = `bold ${size}px Consolas,monospace`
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
  c.fillStyle = '#103449'
  c.fillRect(0, 0, 1600, 900)
  for (let i = 0; i <= 1600; i += 40)
    stroke(`M${i} 0v900 M0 ${i}h1600`, '#193f54', 1)
  box(25, 25, 1550, 850, 1, line)
  stroke('M25 127H1575 M25 783H1575', line, 3)
  text('KCL', 61, 98, 64, brass)
  text('/ ' + project.title, 196, 96, 56, ink, 1110)
  text(size || project.demo ? 'MM' : 'CAD', 1442, 96, 46, line)
  if (!project.demo) {
    if (size) {
      stroke('M892 170V737 M947 347H1506 M947 534H1506', line, 2)
      for (const [i, [label, value]] of (
        [
          ['WIDTH', size.x],
          ['DEPTH', size.z],
          ['HEIGHT', size.y],
        ] as const
      ).entries()) {
        text(label, 962, 229 + 187 * i, 38, line)
        text(
          String(Number((value * 1000).toFixed(3))),
          959,
          309 + 187 * i,
          74,
          ink,
          510
        )
      }
    } else {
      text(project.title, 110, 454, 84, ink, 1350)
      text('KCL PROJECT', 110, 550, 44, line)
    }
    text(project.file, 68, 844, 40, ink, 1430)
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
    c.fillStyle = '#103449'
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
  // Print an axonometric view of the same mesh once per successful export.
  const print = new T.WebGLRenderTarget(800, 640)
  const proof = new T.Mesh(
    new T.PlaneGeometry(0.78, 0.624),
    new T.MeshBasicMaterial({
      map: print.texture,
      transparent: true,
      depthWrite: false,
    })
  )
  proof.position.set(5.16, 2.056, -5.579)
  scene.add(proof)
  const ink = new T.MeshPhongMaterial({ color: 0xa5d9f1, side: T.DoubleSide })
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
    const sun = new T.DirectionalLight(0xffffff, 2.3)
    sun.position.set(-3, 5, 1)
    const mesh = new T.Mesh(geometry, ink)
    mesh.scale.setScalar(2 / size.length())
    bounds.getCenter(mesh.position).multiplyScalar(-mesh.scale.x)
    illustration.add(mesh, sun, new T.AmbientLight(0xb2ddff, 1.05))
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
      sun.dispose()
    }
  }
  return {
    update,
    dispose() {
      ink.dispose()
      print.dispose()
      map.dispose()
    },
  }
}
