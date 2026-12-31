import { box, label, oval, sky, star } from '@src/lib/playground/pixels'
import * as T from 'three'

export function moonGate(scene: T.Scene) {
  const gate = new T.Group()
  gate.name = 'Moonvale portal'
  // East treeline. The artwork's local +Z faces west toward the clearing.
  gate.position.set(11.5, 0, 5.2)
  gate.rotation.y = -Math.PI / 2
  const art = document.createElement('canvas')
  art.width = 176
  art.height = 236
  const context = art.getContext('2d')
  if (!context) return
  scene.add(gate)
  const c = context
  const map = new T.CanvasTexture(art)
  map.colorSpace = T.SRGBColorSpace
  map.magFilter = map.minFilter = T.NearestFilter
  map.generateMipmaps = false
  const surface = new T.Mesh(
    new T.PlaneGeometry(2.64, 3.54),
    new T.MeshBasicMaterial({
      map,
      alphaTest: 0.5,
      side: T.DoubleSide,
      toneMapped: false,
    })
  )
  surface.position.y = 1.77
  gate.add(surface)
  function block(
    x: number,
    y: number,
    w: number,
    h: number,
    d: number,
    color: number
  ) {
    const mesh = new T.Mesh(
      new T.BoxGeometry(w, h, d),
      new T.MeshBasicMaterial({ color })
    )
    mesh.position.set(x, y, 0)
    gate.add(mesh)
    return mesh
  }
  const motes: T.Mesh[] = []
  for (const s of [-1, 1]) {
    block(1.16 * s, 0.18, 0.44, 0.36, 0.53, 0x352850)
    block(1.16 * s, 0.37, 0.47, 0.07, 0.56, 0xffc170)
    block(1.16 * s, 0.43, 0.33, 0.06, 0.34, 0x645697)
    for (let i = 0; i < 12; i++) {
      motes.push(block(0, 0, 0.035, 0.035, 0.035, i % 2 ? 0xffde89 : 0x89fff6))
    }
  }
  let frame = -1
  function draw(t: number) {
    if (frame === Math.floor(t * 12)) {
      return
    }
    frame = Math.floor(t * 12)
    c.clearRect(0, 0, 176, 236)
    function arch(r: number, color: string) {
      oval(c, 88, 90, r, r, color)
      box(c, 88 - r, 90, 2 * r + 1, 146, color)
    }
    arch(86, '#241e45')
    arch(83, '#ffcb76')
    arch(81, '#684e93')
    arch(77, '#352958')
    arch(71, '#5af4ef')
    arch(68, '#effffb')
    arch(66, '#8793eb')
    c.save()
    c.beginPath()
    c.arc(88, 90, 64, Math.PI, 2 * Math.PI)
    c.lineTo(152, 236)
    c.lineTo(24, 236)
    c.clip()
    c.translate(0, 25)
    sky(c, 176, t, 0, 88)
    c.restore()
    for (let i = 0; i <= 10; i++) {
      const a = (i * Math.PI) / 10
      const x = 88 + 76 * Math.cos(a),
        y = 90 - 76 * Math.sin(a)
      if (i === 5) {
        star(c, x, y)
      } else {
        box(c, x - 1, y - 1, 3, 3, '#ffdd8a')
      }
    }
    for (const x of [12, 164]) {
      for (let y = 116; y < 224; y += 32) {
        star(c, x, y)
      }
    }
    box(c, 32, 150, 112, 36, '#191438ea')
    box(c, 32, 150, 112, 1, '#ffcf89')
    box(c, 32, 185, 112, 1, '#ffcf89')
    label(c, 'MOONVALE', 88, 155, 2)
    label(c, 'WALK THROUGH', 88, 174, 1, '#8afff5')
    map.needsUpdate = true
    motes.forEach((m, i) => {
      const h = (t * 0.42 + i * 0.83) % 3.6
      m.position.set(
        (i % 2 ? 1 : -1) *
          (1.32 +
            0.18 * Math.sin(i * 17 + t) -
            Math.max(0, h - 2.5) ** 2 * 0.63),
        h,
        0.14 + 0.14 * Math.sin(i)
      )
      m.rotation.z = t + i
      m.scale.setScalar(Math.sin((h * Math.PI) / 3.6))
    })
  }
  draw(0)
  function crossed(x: number, z: number, p: T.Vector3) {
    if (p.x === x) {
      return false
    }
    const t = (gate.position.x - x) / (p.x - x)
    if (t <= 0 || t > 1) {
      return false
    }
    // Test the intersection itself, inside the narrowest part of the bases.
    return Math.abs(z + (p.z - z) * t - gate.position.z) < 0.92
  }
  const landing = {
    x: gate.position.x - 2,
    y: 1.65,
    z: gate.position.z,
    yaw: Math.PI / 2,
    pitch: 0,
  }
  return { draw, crossed, map, landing }
}
