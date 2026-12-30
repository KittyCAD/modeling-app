import * as THREE from 'three'

type Footprint = { minX: number; maxX: number; minZ: number; maxZ: number }

const oak = 0xb8713c
const honey = 0xe9a75c
const walnut = 0x693b28
const dark = 0x332b29
const iron = 0x293945
const steel = 0x98a9ad
const chalk = 0xffe6b4
const red = 0xc54730
const spruce = 0x265657
const sides = [-1, 1]
const quarter = Math.PI / 2

export function addBuildings(scene: THREE.Scene): Footprint[] {
  const walls: Footprint[] = []
  const cube = new THREE.BoxGeometry()
  const tube = new THREE.CylinderGeometry(0.5, 0.5, 1, 12)
  const stone = new THREE.DodecahedronGeometry(0.5)
  const shapes = { box: cube, lamp: cube, disc: tube, bulb: tube, stone }
  type Shape = keyof typeof shapes
  const batches = new Map<Shape, { color: number; matrix: THREE.Matrix4 }[]>()
  let frame = new THREE.Matrix4()

  // Dimensions, trim and collision footprints share a building-local frame.
  function at(x: number, z: number, yaw: number, draw: () => void) {
    const parent = frame
    frame = parent
      .clone()
      .multiply(new THREE.Matrix4().makeRotationY(yaw).setPosition(x, 0, z))
    draw()
    frame = parent
  }
  function block(x: number, z: number, width: number, depth: number) {
    const a = new THREE.Vector3(x - width / 2, 0, z - depth / 2).applyMatrix4(
      frame
    )
    const b = new THREE.Vector3(x + width / 2, 0, z + depth / 2).applyMatrix4(
      frame
    )
    walls.push({
      minX: Math.min(a.x, b.x),
      maxX: Math.max(a.x, b.x),
      minZ: Math.min(a.z, b.z),
      maxZ: Math.max(a.z, b.z),
    })
  }
  function box(
    color: number,
    x: number,
    y: number,
    z: number,
    width: number,
    height: number,
    depth: number,
    roll = 0,
    tilt = 0,
    shape: Shape = 'box'
  ) {
    const matrix = new THREE.Matrix4().makeRotationFromEuler(
      new THREE.Euler(tilt, 0, roll)
    )
    matrix
      .scale(new THREE.Vector3(width, height, depth))
      .setPosition(x, y, z)
      .premultiply(frame)
    const parts = batches.get(shape) ?? []
    parts.push({ color, matrix })
    batches.set(shape, parts)
  }

  function lantern(x: number, y: number, z: number) {
    box(iron, x, y, z, 0.16, 0.44, 0.16)
    box(0xffda80, x, y, z + 0.14, 0.18, 0.28, 0.18, 0, 0, 'lamp')
    for (const s of sides) {
      box(iron, x, y + 0.16 * s, z + 0.14, 0.27, 0.05, 0.27)
      box(iron, x + s * 0.09, y, z + 0.23, 0.02, 0.28, 0.02)
    }
  }

  function windowFrame(
    width: number,
    base: number,
    height: number,
    columns: number
  ) {
    for (const s of sides) {
      box(
        chalk,
        s * (width / 2 + 0.035),
        base + height / 2,
        0,
        width > 2 ? 0.14 : 0.1,
        height,
        0.25
      )
      box(chalk, 0, base + (height * (s + 1)) / 2, 0, width + 0.28, 0.11, 0.29)
    }
    for (let i = 1; i < columns; i++) {
      box(
        honey,
        width * (i / columns - 0.5),
        base + height / 2,
        0,
        0.055,
        height,
        0.1
      )
    }
    box(honey, 0, base + height * 0.55, 0, width, 0.055, 0.1)
  }

  function roof(half: number, eaves: number, rise: number, workshop: boolean) {
    const pitch = Math.atan(rise / half)
    const run = half + 0.44
    const length = run / Math.cos(pitch)
    const y = eaves + rise - (run * Math.tan(pitch)) / 2
    const paint = workshop ? 0x344d5c : 0xb94834
    const cap = workshop ? 0x59707a : 0xe16a42
    for (const s of sides) {
      box(walnut, (s * run) / 2, y - 0.1, -3, length, 0.13, 7.04, -s * pitch)
      box(paint, (s * run) / 2, y, -3, length, 0.13, 7.12, -s * pitch)
      for (let i = 0; i <= 14; i++) {
        box(
          cap,
          (s * run) / 2,
          y + 0.08,
          i * 0.5 - 6.5,
          length,
          0.06,
          0.045,
          -s * pitch
        )
      }
      for (const z of [0.55, -6.55]) {
        box(
          dark,
          (s * run) / 2,
          y - 0.15,
          z,
          length + 0.05,
          0.19,
          0.17,
          -s * pitch
        )
        box(
          workshop ? honey : chalk,
          (s * run) / 2,
          y - 0.03,
          z + 0.03,
          length + 0.12,
          0.19,
          0.19,
          -s * pitch
        )
      }
      box(paint, s * run, eaves - 0.44 * Math.tan(pitch), -3, 0.12, 0.23, 7.24)
    }
    box(cap, 0, eaves + rise + 0.06, -3, 0.2, 0.19, 7.38)
  }

  function shell(
    half: number,
    eaves: number,
    rise: number,
    entry: number,
    workshop: boolean
  ) {
    const base = workshop ? 0xb76933 : 0x286762
    const trim = workshop ? walnut : chalk
    const palette = workshop
      ? [0xcf8143, 0xd98c49, 0xd38342]
      : [0x33746d, 0x33706a, 0x306b67]
    const doorTop = workshop ? 2.72 : 2.35
    for (let i = 0; i < 24; i++) {
      box(
        workshop
          ? [0x878482, 0x898681][i % 2]
          : [0x99613c, 0xae7447, 0xa46b42][i % 3],
        0,
        0.026,
        -0.125 - i * 0.25,
        half * 2,
        0.1,
        0.247
      )
    }
    block(0, -5.93, half * 2, 0.18)
    box(base, 0, eaves / 2, -5.93, half * 2, eaves, 0.16)
    for (const s of sides) {
      const wallWidth = half - entry / 2
      const x = s * (half - wallWidth / 2)
      block(x, -0.07, wallWidth, 0.19)
      if (workshop) {
        box(base, x, eaves / 2, -0.07, wallWidth, eaves, 0.17)
      } else {
        const pane = 1.46
        const flank = (wallWidth - pane) / 2
        for (const side of sides) {
          box(
            base,
            x + (side * (flank + pane)) / 2,
            eaves / 2,
            -0.07,
            flank,
            eaves,
            0.16
          )
        }
        box(base, x, 0.5, -0.07, pane, 1, 0.16)
        box(base, x, (eaves + 2.28) / 2, -0.07, pane, eaves - 2.28, 0.16)
        at(x, -0.07, 0, () => windowFrame(pane, 1, 1.28, 2))
        for (let i = 0; i < 14; i++) {
          const h = ((i + 0.5) * eaves) / 14
          if (h < 1 || h > 2.28) {
            box(
              palette[i % 3],
              x,
              h,
              0.019,
              wallWidth,
              eaves / 14 - 0.013,
              0.032
            )
          } else {
            for (const side of sides) {
              box(
                palette[i % 3],
                x + (side * (flank + pane)) / 2,
                h,
                0.019,
                flank,
                eaves / 14 - 0.013,
                0.032
              )
            }
          }
        }
      }
      block(s * (half - 0.07), -3, 0.18, 6)
      at(s * (half - 0.07), -3, s * quarter, () => {
        for (const side of sides) {
          box(base, side * 2.25, eaves / 2, 0, 1.5, eaves, 0.15)
          box(trim, side * 2.89, eaves / 2, 0, 0.2, eaves, 0.24)
        }
        box(base, 0, 0.51, 0, 3, 1.02, 0.15)
        box(base, 0, (eaves + 2.35) / 2, 0, 3, eaves - 2.35, 0.15)
        windowFrame(3, 1.02, 1.33, 5)
        box(walnut, 0, 0.17, 0, 6, 0.23, 0.24)
        box(trim, 0, eaves - 0.28, 0, 6, 0.19, 0.23)
      })
      box(trim, s * (half - 0.09), eaves / 2, 0, 0.2, eaves, 0.23)
      box(trim, s * (entry / 2 + 0.055), doorTop / 2, 0, 0.17, doorTop, 0.29)
      box(walnut, x, 0.15, 0, wallWidth, 0.25, 0.21)
    }
    box(base, 0, (doorTop + eaves) / 2, -0.07, entry, eaves - doorTop, 0.16)
    box(trim, 0, doorTop, -0.03, entry + 0.48, 0.16, 0.29)
    for (const z of [-5.93, -0.07]) {
      const count = Math.ceil(rise / 0.18)
      for (let i = 0; i < count; i++) {
        box(
          palette[i % 3],
          0,
          eaves + (rise * (i + 0.5)) / count,
          z,
          2 * half * (1 - i / count),
          rise / count,
          0.18
        )
      }
      box(walnut, 0, eaves - 0.15, z, half * 2, 0.2, 0.4)
      box(walnut, 0, eaves + rise / 2, z, 0.15, rise, 0.28)
    }
    for (const z of [-1.24, -4.76]) {
      box(walnut, 0, eaves - 0.25, z, half * 2, 0.18, 0.19)
      for (const s of sides) {
        box(
          oak,
          (s * half) / 2,
          eaves + rise / 2 - 0.25,
          z,
          Math.hypot(half, rise),
          0.13,
          0.19,
          -s * Math.atan(rise / half)
        )
      }
      box(iron, 0, eaves - 0.4, z, 0.04, 0.27, 0.04)
      box(iron, 0, eaves - 0.53, z, 0.57, 0.1, 0.57, 0, 0, 'disc')
      box(0xffdc8c, 0, eaves - 0.59, z, 0.4, 0.06, 0.4, 0, 0, 'bulb')
    }
    roof(half, eaves, rise, workshop)
  }

  function planter(x: number) {
    block(x, 0.22, 1.6, 0.42)
    box(walnut, x, 0.77, 0.22, 1.58, 0.26, 0.37)
    box(oak, x, 0.88, 0.22, 1.68, 0.09, 0.44)
    for (let i = -4; i <= 4; i++) {
      const px = x + i * 0.17
      const h = 1.05 + Math.cos(i * 2) * 0.045
      box(
        i % 2 === 0 ? 0x659035 : 0x457839,
        px,
        0.98,
        0.28,
        0.31,
        0.23,
        0.29,
        i * 2,
        0,
        'stone'
      )
      box(
        [0xffc746, 0xff7051, 0xffe9ab][(i + 4) % 3],
        px,
        h,
        0.36,
        0.13,
        0.14,
        0.13,
        i,
        0,
        'stone'
      )
    }
  }
  function porch() {
    for (const s of sides) {
      planter(s * 2.25)
      block(s * 1.32, 1.14, 0.17, 0.17)
      box(oak, s * 1.32, 1.2, 1.14, 0.17, 2.4, 0.17)
      box(walnut, s * 1.32, 0.25, 1.14, 0.26, 0.42, 0.26)
      box(oak, s * 1.07, 2.05, 1.14, 0.14, 0.71, 0.13, s * 0.76)
      lantern(s * 1.21, 1.83, 0.09)
    }
    for (let i = 0; i < 7; i++) {
      box(i % 2 ? oak : 0xc68245, 0, 0.021, 0.11 + i * 0.22, 3.18, 0.12, 0.216)
    }
    box(walnut, 0, 2.37, 1.16, 3.31, 0.15, 0.19)
    box(0x9c3926, 0, 2.61, 0.72, 3.42, 0.13, 1.57, 0, 0.25)
    box(chalk, 0, 2.39, 1.48, 3.44, 0.15, 0.12)
    for (let i = -3; i <= 3; i++) {
      box(0xdb5a32, i * 0.5, 2.69, 0.72, 0.055, 0.04, 1.61, 0, 0.25)
    }
    box(walnut, 0, 3.83, 0.09, 1.4, 0.18, 1.4, 0, quarter, 'disc')
    box(chalk, 0, 3.83, 0.18, 1.26, 0.11, 1.26, 0, quarter, 'disc')
    box(0xffc568, 0, 3.83, 0.244, 1.06, 0.02, 1.06, 0, quarter, 'bulb')
    for (const angle of [0, quarter]) {
      box(walnut, 0, 3.83, 0.27, 1.1, 0.065, 0.06, angle)
    }
    block(-0.9, -0.92, 0.1, 1.84)
    box(0xa54a2b, -0.9, 1.19, -0.92, 0.11, 2.22, 1.78)
    for (const y of [0.36, 2]) {
      box(walnut, -0.87, y, -0.92, 0.14, 0.13, 1.78)
    }
    box(honey, -0.79, 1.09, -1.62, 0.12, 0.11, 0.11, 0, 0, 'stone')
  }

  function cabin() {
    shell(3.6, 3.02, 2.37, 1.86, false)
    porch()
    box(0x942f24, 0, 0.088, -3.39, 3.2, 0.012, 2.43)
    box(0xe1a054, 0, 0.099, -3.39, 2.95, 0.012, 2.15)
    box(0xa7442e, 0, 0.11, -3.39, 2.83, 0.012, 2.03)
    for (let i = -2; i <= 2; i++) {
      box(chalk, i * 0.49, 0.122, -3.39, 0.29, 0.018, 0.29, 0, 0, 'disc')
    }
    // Stone hearth, mantel and flue.
    block(0, -5.33, 2.3, 1.04)
    box(0x887567, 0, 0.19, -5.34, 2.3, 0.26, 1.06)
    box(dark, 0, 0.89, -5.67, 1.88, 1.24, 0.28)
    for (const s of sides) {
      for (let row = 0; row < 4; row++) {
        box(
          row % 2 ? 0x857673 : 0x957f71,
          s * 0.82,
          0.46 + row * 0.29,
          -5.47,
          0.38,
          0.28,
          0.8
        )
      }
    }
    box(walnut, 0, 1.52, -5.43, 2.22, 0.19, 0.99)
    for (let i = 0; i < 5; i++) {
      box(
        0xff6e21,
        (i - 2) * 0.22,
        0.53,
        -5.28,
        0.19,
        0.39 + (i % 2) * 0.26,
        0.17,
        Math.cos(i) * 0.25,
        0,
        'lamp'
      )
      box(0xffce54, (i - 2) * 0.22, 0.47, -5.18, 0.12, 0.28, 0.13, 0, 0, 'lamp')
    }
    for (let row = 0; row < 10; row++) {
      box(
        row % 2 ? 0x8a7770 : 0x9c8774,
        0,
        1.72 + row * 0.24,
        -5.52,
        1.29,
        0.236,
        0.63
      )
    }
    block(-2.42, -4.52, 1.52, 2.57)
    box(walnut, -2.42, 0.32, -4.52, 1.52, 0.48, 2.57)
    box(chalk, -2.42, 0.65, -4.52, 1.46, 0.23, 2.55)
    box(chalk, -2.42, 0.83, -5.33, 1, 0.15, 0.52)
    box(0xc4513c, -2.42, 0.72, -4.08, 1.54, 0.25, 1.69)
    for (const z of [-4.8, -4.66, -3.42, -3.54]) {
      box(honey, -2.42, 0.852, z, 1.54, 0.02, 0.057)
    }
    block(2.27, -5.51, 1.69, 0.66)
    box(walnut, 2.27, 1.2, -5.55, 1.69, 2.27, 0.54)
    for (let row = 0; row < 4; row++) {
      const y = 0.34 + row * 0.51
      box(oak, 2.27, y, -5.45, 1.74, 0.08, 0.58)
      for (let i = 0; i < 9; i++) {
        const h = 0.34 + Math.sin(i * 4 + row) * 0.055
        box(
          [red, 0x347276, honey, chalk, 0x49816b][(i + row) % 5],
          1.61 + 0.14 * i,
          y + 0.04 + h / 2,
          -5.24,
          0.13,
          h,
          0.19
        )
      }
    }
    block(2.62, -1.74, 1.14, 1.1)
    box(spruce, 2.62, 0.34, -1.74, 1.14, 0.56, 1.1)
    box(0x3b7569, 3.08, 0.87, -1.74, 0.21, 0.89, 1.09)
    for (const s of sides) {
      box(0x34655a, 2.58, 0.73, -1.74 + s * 0.45, 1.06, 0.31, 0.21)
    }
    for (let i = 0; i < 7; i++) {
      box(
        i % 2 ? 0x8e786d : 0x9e8778,
        -2.13,
        3.83 + 0.26 * i,
        -4.48,
        0.71,
        0.26,
        0.77
      )
    }
    box(dark, -2.13, 5.58, -4.48, 0.88, 0.14, 0.92)
    box(iron, -2.13, 5.75, -4.48, 0.48, 0.22, 0.54)
  }
  function sign() {
    box(walnut, 0, 3.64, 0.21, 3.34, 0.81, 0.16)
    box(honey, 0, 3.64, 0.305, 3.25, 0.72, 0.04)
    box(iron, 0, 3.64, 0.33, 3.18, 0.65, 0.04)
    for (const s of sides) {
      box(steel, s * 1.48, 3.64, 0.36, 0.065, 0.04, 0.065, 0, quarter, 'disc')
    }
    // Raised lettering follows a four-by-six grid on the fascia.
    const glyphs = {
      C: '46 06 00 40',
      L: '06 00 40',
      W: '06 10 23 30 46',
      O: '00 06 46 40 00',
      R: '00 06 46 43 03 13 40',
      K: '00 06,03 46,03 40',
      S: '46 06 03 43 40 00',
      H: '00 06,03 43,40 46',
      P: '00 06 46 43 03',
    }
    const letters = [
      glyphs.K,
      glyphs.C,
      glyphs.L,
      glyphs.W,
      glyphs.O,
      glyphs.R,
      glyphs.K,
      glyphs.S,
      glyphs.H,
      glyphs.O,
      glyphs.P,
    ]
    letters.forEach((glyph, i) => {
      for (const path of glyph.split(',')) {
        const points = path.split(' ')
        for (let n = 1; n < points.length; n++) {
          const [x, y] = [...points[n - 1]].map(Number)
          const [u, v] = [...points[n]].map(Number)
          const px =
            (i - 5) * 0.233 + (i < 3 ? -0.08 : 0.08) + (x + u - 4) * 0.018
          const py = 3.64 + (y + v - 6) * 0.026
          const dx = (u - x) * 0.036
          const dy = (v - y) * 0.052
          box(
            chalk,
            px,
            py,
            0.366,
            Math.hypot(dx, dy) + 0.032,
            0.042,
            0.035,
            Math.atan2(dy, dx),
            0,
            'lamp'
          )
        }
      }
    })
  }

  function workbench() {
    block(0, -5.27, 4.23, 1.12)
    box(walnut, 0, 0.99, -5.28, 4.2, 0.14, 1.06)
    box(honey, 0, 1.08, -5.28, 4.25, 0.08, 1.1)
    box(iron, 0, 1.97, -5.78, 3.81, 1.53, 0.09)
    box(0xb98858, 0, 1.97, -5.72, 3.68, 1.4, 0.06)
    for (let i = -11; i <= 11; i++) {
      for (let row = 0; row < 8; row++) {
        box(walnut, i * 0.15, 1.43 + row * 0.15, -5.683, 0.022, 0.022, 0.018)
      }
    }
    for (const s of sides) {
      for (const z of [-5.67, -4.91]) {
        box(iron, s * 1.88, 0.52, z, 0.15, 0.94, 0.15)
      }
      box(oak, s * 1.15, 1.98, -5.6, 0.09, 0.89, 0.09, 0.21 * s)
      box(iron, s * 1.07, 2.35, -5.58, 0.39, 0.18, 0.13, 0.21 * s)
      box(red, s * 1.22, 1.67, -5.59, 0.12, 0.31, 0.12, 0.21 * s)
      lantern(s * 1.95, 2.17, -5.71)
    }
    for (let i = -2; i <= 2; i++) {
      const x = i * 0.28
      const y = 1.75 + 0.055 * i
      box(steel, x, 2.15, -5.61, 0.07, 0.49, 0.04)
      box([red, honey, spruce][(i + 2) % 3], x, y, -5.61, 0.13, 0.41, 0.09)
    }
    box(0x366795, -1.39, 1.21, -4.86, 0.53, 0.21, 0.38)
    for (const s of sides) {
      box(iron, -1.39 + s * 0.17, 1.38, -4.86, 0.1, 0.22, 0.35)
    }
    box(steel, -1.39, 1.21, -4.59, 0.04, 0.36, 0.05, 0.63)
    // Bench drill and rolling cabinet.
    box(spruce, 1.35, 1.16, -5.16, 0.65, 0.1, 0.6)
    box(steel, 1.35, 1.59, -5.33, 0.09, 0.91, 0.09, 0, 0, 'disc')
    box(spruce, 1.35, 1.94, -5.16, 0.44, 0.26, 0.65)
    box(iron, 1.35, 1.73, -5.01, 0.13, 0.16, 0.13, 0, 0, 'disc')
    box(steel, 1.35, 1.54, -5.01, 0.034, 0.23, 0.034, 0, 0, 'disc')
    box(red, 1.04, 0.52, -5.18, 1.31, 0.78, 0.78)
    for (let row = 0; row < 4; row++) {
      box(iron, 1.04, 0.31 + row * 0.16, -4.77, 1.14, 0.07, 0.03)
      box(steel, 1.04, 0.32 + row * 0.16, -4.75, 0.78, 0.045, 0.03)
    }
  }

  function workshop() {
    shell(3.5, 3.45, 1.76, 3.6, true)
    sign()
    box(iron, 0, 2.94, 0.21, 7.5, 0.12, 0.16)
    for (const s of sides) {
      const x = s * 2.75
      block(x, 0.22, 1.8, 0.34)
      for (let i = 0; i < 9; i++) {
        box(
          i % 2 ? 0x29504f : 0x2e5a58,
          x + 0.2 * (i - 4),
          1.42,
          0.15,
          0.197,
          2.61,
          0.12
        )
      }
      for (const d of sides) {
        box(iron, x + d * 0.6, 2.76, 0.24, 0.11, 0.52, 0.08)
        box(oak, x + d * 0.82, 1.42, 0.245, 0.13, 2.6, 0.1)
        box(oak, x, 1.42 + d * 1.24, 0.245, 1.76, 0.13, 0.1)
        box(oak, x, 1.42, 0.245, 0.12, 2.79, 0.09, d * 0.57)
      }
      box(iron, x - s * 0.66, 1.3, 0.34, 0.06, 0.48, 0.09)
      lantern(x, 2.24, 0.33)
      block(s * 2.95, -4.91, 0.72, 1.78)
      for (const pos of sides) {
        box(iron, s * 2.95, 1.39, -4.91 + 0.79 * pos, 0.54, 2.58, 0.08)
      }
      for (let row = 0; row < 4; row++) {
        const y = 0.25 + row * 0.62
        box(honey, s * 2.95, y, -4.91, 0.66, 0.08, 1.79)
        for (let bin = 0; bin < 3; bin++) {
          const z = -4.91 + 0.5 * (bin - 1)
          box(
            [red, spruce, iron][(row + bin) % 3],
            s * 2.95,
            y + 0.24,
            z,
            0.51,
            0.39,
            0.44
          )
          box(chalk, s * 2.69, y + 0.26, z, 0.02, 0.11, 0.24)
        }
      }
    }
    workbench()
    block(-2.77, -1.52, 0.94, 1.92)
    for (let i = 0; i < 6; i++) {
      const x = -2.76 + ((i % 3) - 1) * 0.31
      const y = 0.24 + Math.floor(i / 3) * 0.32
      box(walnut, x, y, -1.53, 0.32, 1.83, 0.32, 0, quarter, 'disc')
      box(honey, x, y, -0.6, 0.26, 0.045, 0.26, 0, quarter, 'disc')
    }
  }

  at(-5, 0, 0, cabin)
  at(5.5, 0, 0, workshop)
  for (const [shape, parts] of batches) {
    const lit = shape !== 'lamp' && shape !== 'bulb'
    const mesh = new THREE.InstancedMesh(
      shapes[shape],
      lit ? new THREE.MeshLambertMaterial() : new THREE.MeshBasicMaterial(),
      parts.length
    )
    mesh.name = `Lakeside buildings ${shape}`
    mesh.castShadow = lit
    mesh.receiveShadow = lit
    parts.forEach(({ matrix, color }, i) => {
      mesh.setMatrixAt(i, matrix)
      mesh.setColorAt(i, new THREE.Color(color))
    })
    scene.add(mesh)
  }
  return walls
}
