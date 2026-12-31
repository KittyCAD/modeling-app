import * as T from 'three'

type Brush = CanvasRenderingContext2D

export function texture(
  width: number,
  height: number,
  paint: (c: Brush) => void
) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const c = canvas.getContext('2d')
  if (c) paint(c)
  const result = new T.CanvasTexture(canvas)
  result.colorSpace = T.SRGBColorSpace
  result.anisotropy = 4
  return result
}

function wash(
  c: Brush,
  x: number,
  y: number,
  rx: number,
  ry: number,
  tint: string
) {
  c.save()
  c.translate(x, y)
  c.scale(rx, ry)
  const gradient = c.createRadialGradient(0, 0, 0, 0, 0, 1)
  gradient.addColorStop(0, tint)
  gradient.addColorStop(1, tint.slice(0, 7) + '00')
  c.fillStyle = gradient
  c.fillRect(-1, -1, 2, 2)
  c.restore()
}

function pegboard(c: Brush) {
  const finish = c.createLinearGradient(0, 0, 0, 700)
  finish.addColorStop(0, '#253538')
  finish.addColorStop(0.09, '#577570')
  finish.addColorStop(0.5, '#365458')
  finish.addColorStop(1, '#1a343c')
  c.fillStyle = finish
  c.fillRect(0, 0, 1900, 700)
  for (const x of [0, 1900]) wash(c, x, 273, 403, 550, '#ffb64e50')
  const rim = c.createLinearGradient(0, 0, 0, 12)
  rim.addColorStop(0, '#102024')
  rim.addColorStop(1, '#a1ad89')
  for (let x = 25; x < 1900; x += 50) {
    for (let y = 25; y < 700; y += 50) {
      c.save()
      c.translate(x, y - 6)
      c.fillStyle = rim
      c.beginPath()
      c.arc(0, 6, 6, 0, Math.PI * 2)
      c.fill()
      c.fillStyle = '#101e22'
      c.beginPath()
      c.arc(0, 6, 4.5, 0, Math.PI * 2)
      c.fill()
      c.restore()
    }
  }
  // Shallow relief shadows below the drawing frame and hanging tools.
  c.shadowColor = '#07181def'
  c.shadowOffsetY = 14
  c.shadowBlur = 17
  c.fillStyle = '#0a1f2480'
  c.fillRect(530, 58, 840, 500)
  c.shadowBlur = 0
  c.shadowColor = 'transparent'
  wash(c, 205, 319, 109, 243, '#030e17bc')
  wash(c, 397, 358, 64, 277, '#030e17bc')
  wash(c, 436, 166, 131, 48, '#030e17bc')
  for (let i = 0; i < 4; i++) wash(c, 1448 + 95 * i, 275, 61, 189, '#07131bcc')
  wash(c, 1590, 370, 266, 71, '#07131bf0')
}

function benchtop(c: Brush) {
  // The strip joints and fine fibres run along the length of the maple top.
  const tones = ['#ba7743', '#d09658', '#c4894e', '#d59b5a', '#cc9258']
  let seed = 731
  function random() {
    seed = (seed * 16807) % 2147483647
    return seed / 2147483647
  }
  for (let i = 0; i < 11; i++) {
    c.fillStyle = tones[(i * 3 + Math.floor(i / 3)) % tones.length]
    c.fillRect(0, 50 * i, 2125, 50)
    for (let n = 0; n < 110; n++) {
      const x = random() * 2440 - 315
      const y = 50 * i + random() * 49
      c.strokeStyle = n % 3 ? '#70311326' : '#ffe3a745'
      c.lineWidth = 0.4 + random()
      c.beginPath()
      c.moveTo(x, y)
      c.bezierCurveTo(
        x + 90,
        y + 3 * random(),
        x + 200,
        y - 5 * random(),
        x + 240 + random() * 260,
        y
      )
      c.stroke()
    }
    c.fillStyle = '#461d0d60'
    c.fillRect(0, 50 * i, 2125, 1.4)
    c.fillStyle = '#ffeba462'
    c.fillRect(0, 50 * i + 1, 2125, 1)
  }
  const shade = c.createLinearGradient(0, 0, 0, 550)
  shade.addColorStop(0, '#361c1ad9')
  shade.addColorStop(0.58, '#3a201000')
  shade.addColorStop(1, '#73372132')
  c.fillStyle = shade
  c.fillRect(0, 0, 2125, 550)
  wash(c, 1050, 283, 990, 460, '#ffdd88aa')
  c.shadowBlur = 22
  c.shadowColor = '#41231bdc'
  c.shadowOffsetY = 6
  c.fillStyle = '#492c21'
  c.fillRect(763, 156, 599, 349)
}

function cuttingMat(c: Brush) {
  const light = c.createRadialGradient(850, 450, 100, 960, 560, 1120)
  light.addColorStop(0, '#2a635f')
  light.addColorStop(1, '#153c3c')
  c.fillStyle = light
  c.fillRect(0, 0, 1920, 1120)
  // A 480 × 280 mm mat at the same scale as the tools.
  for (const gap of [40, 200]) {
    c.strokeStyle = gap === 40 ? '#bceee632' : '#caede965'
    c.lineWidth = gap === 40 ? 1.5 : 2
    c.beginPath()
    for (let x = 40; x <= 1880; x += gap) {
      c.moveTo(x, 40)
      c.lineTo(x, 1080)
    }
    for (let y = 40; y <= 1080; y += gap) {
      c.moveTo(40, y)
      c.lineTo(1880, y)
    }
    c.stroke()
  }
  c.strokeRect(40, 40, 1840, 1040)

  for (let y = 60; y < 1080; y += 40) {
    c.fillStyle = '#b2e5d23d'
    for (let x = 60; x < 1880; x += 40) c.fillRect(x - 1, y - 1, 2, 2)
  }
  c.strokeStyle = '#d4e7cb9d'
  c.lineWidth = 2
  c.strokeRect(32, 32, 1856, 1056)
  c.fillStyle = '#d1dcb9'
  c.font = 'bold 23px monospace'
  c.textAlign = 'center'
  for (let i = 0; i <= 460; i++) {
    const tick = i % 10 === 0 ? 23 : i % 5 === 0 ? 15 : 7
    const x = 40 + i * 4
    c.fillRect(x - 0.8, 1119, 1.6, -tick)
    c.fillRect(x - 0.8, 1, 1.6, tick)
    if (i % 50 === 0) c.fillText(String(i), x, 1070)
    if (i <= 260) {
      c.fillRect(1, x - 0.8, tick, 1.6)
      c.fillRect(1919, x - 0.8, -tick, 1.6)
    }
  }
  c.fillText('mm', 1837, 1070)
  for (const side of [-1, 1]) {
    c.save()
    c.translate(960 + 920 * side, 40)
    c.scale(-side, 1)
    c.strokeStyle = '#c3ebdc55'
    c.lineWidth = 1.8
    c.beginPath()
    for (const r of [200, 400]) {
      c.moveTo(r, 0)
      c.arc(0, 0, r, 0, Math.PI / 2)
    }
    for (let i = 1; i < 90; i++) {
      const a = (i * Math.PI) / 180
      const r = i % 15 === 0 ? 0 : i % 5 === 0 ? 380 : 391
      c.moveTo(r * Math.cos(a), r * Math.sin(a))
      c.lineTo(400 * Math.cos(a), 400 * Math.sin(a))
    }
    c.stroke()
    c.fillStyle = '#efc17c'
    for (const y of [0, 1040]) {
      c.fillRect(-5, y - 5, 83, 10)
      c.fillRect(-5, y - 5, 10, y === 0 ? 83 : -73)
    }
    c.restore()
  }
}

function floor(c: Brush) {
  // The floor is one metre per 200 px, north at the top of the sheet.
  c.filter = 'blur(25px)'
  c.fillStyle = '#19171caf'
  for (const [x, y, w, d] of [
    [0, 0, 1400, 48],
    [0, 0, 37, 1200],
    [1363, 0, 37, 1200],
    [277, 10, 846, 221],
    [773, 10, 270, 222],
    [40, 37, 139, 355],
    [1221, 37, 139, 355],
    [66, 700, 164, 379],
  ])
    c.fillRect(x, y, w, d)
  c.filter = 'none'
  for (const x of [325, 1075]) wash(c, x, 211, 65, 40, '#181016c5')
  wash(c, 906, 205, 168, 64, '#181016cb')
  wash(c, 701, 245, 562, 348, '#24120f70')
  c.shadowColor = '#130d10'
  c.shadowBlur = 13
  c.shadowOffsetY = 6
  c.fillStyle = '#15272b'
  c.beginPath()
  c.roundRect(389, 267, 622, 264, 17)
  c.fill()
  c.shadowBlur = 0
  c.strokeStyle = '#515f59'
  c.lineWidth = 4
  c.stroke()
  c.beginPath()
  c.roundRect(399, 277, 602, 244, 11)
  c.strokeStyle = '#bd975b'
  c.lineWidth = 2
  c.stroke()
  for (let z = 287; z < 515; z += 6) {
    c.fillStyle = '#0e1b20'
    c.fillRect(410, z, 580, 3)
    c.fillStyle = '#344345'
    c.fillRect(410, z + 3, 580, 2)
  }
}

export function workshopSurfaces(scene: T.Scene) {
  const maps: T.Texture[] = []
  function surface(
    name: string,
    map: T.Texture,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    wall = false,
    alpha = false
  ) {
    maps.push(map)
    const material = new T.MeshBasicMaterial({
      map,
      transparent: alpha,
      depthWrite: !alpha,
    })
    const panel = new T.Mesh(new T.PlaneGeometry(w, h), material)
    panel.name = name
    panel.position.set(x, y, z)
    if (!wall) panel.rotation.x = -Math.PI / 2
    scene.add(panel)
    return panel
  }
  surface(
    'Tool wall',
    texture(1900, 700, pegboard),
    5.5,
    1.965,
    -5.653,
    3.8,
    1.4,
    true
  )
  surface(
    'Maple top',
    texture(2125, 550, benchtop),
    5.5,
    1.1205,
    -5.28,
    4.25,
    1.1
  )
  const backing = new T.Mesh(
    new T.BoxGeometry(1.2, 0.01, 0.7),
    new T.MeshBasicMaterial({ color: 0x102728 })
  )
  backing.position.set(5.5, 1.1255, -5.17)
  scene.add(backing)
  surface(
    'Cutting mat',
    texture(1920, 1120, cuttingMat),
    5.5,
    1.131,
    -5.17,
    1.2,
    0.7
  )
  surface(
    'Workshop floor',
    texture(1400, 1200, floor),
    5.5,
    0.078,
    -3,
    6.98,
    5.98,
    false,
    true
  )
  const lamp = new T.PointLight(0xffedd1, 3.55, 3.7, 2)
  lamp.name = 'Bench light'
  lamp.position.set(4.83, 2.48, -4.77)
  scene.add(lamp)

  const halo = texture(128, 128, (c) => wash(c, 64, 64, 64, 64, '#ffb948a0'))
  for (const s of [-1, 1]) {
    const glow = surface(
      'Lantern glow',
      halo,
      5.5 + 2.17 * s,
      2.096,
      -5.648,
      1.35,
      1.63,
      true,
      true
    )
    glow.material.blending = T.AdditiveBlending
  }
  return () => {
    for (const map of new Set(maps)) map.dispose()
    scene.remove(lamp)
    lamp.dispose()
  }
}
