import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { weave } from './weave'
import * as THREE from 'three'
import { cedar, glazing, concrete, workshopSign } from './lodge'

type Footprint = { minX: number; maxX: number; minZ: number; maxZ: number }

const oak = 0xac744a
const honey = 0xdaa366
const walnut = 0x72492f
const dark = 0x332b29
const iron = 0x293945
const steel = 0x98a9ad
const chalk = 0xebd6ad
const red = 0xc54730
const spruce = 0x415b51
const sides = [-1, 1]
const quarter = Math.PI / 2

export function addBuildings(scene: THREE.Scene): Footprint[] {
  const walls: Footprint[] = []
  const cube = new THREE.BoxGeometry()
  const tube = new THREE.CylinderGeometry(0.5, 0.5, 1, 32)
  const stone = new THREE.DodecahedronGeometry(0.5)
  const shapes = {
    soft: new RoundedBoxGeometry(1,1,1,3,0.21),
    welt: new RoundedBoxGeometry(1,1,1,2,0.09),
    rug: cube,
    quilt: cube,
    shade: new THREE.CylinderGeometry(0.32,0.5,1,32),
    box: cube,
    wood: cube,
    lamp: cube,
    glass: cube,
    slab: cube,
    roof: cube,
    ring: new THREE.TorusGeometry(0.5, 0.019, 8, 64),
    hood: new THREE.CylinderGeometry(0.19, 0.5, 1, 24),
    disc: tube,
    bulb: tube,
    stone,
  }
  const finishes = new Set([
    oak,
    honey,
    walnut,
    chalk,
    spruce,
    0x86512e,
    0x2c5248,
    0xbc8753,
    0xc28a57,
    0xbe8451,
    0x517062,
    0x526e60,
    0x4e6a5d,
    0x99613c,
    0xae7447,
    0xa46b42,
    0xc68245,
    0xa54a2b,
    0x294f49,
    0x2d544d,
  ])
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
    if (shape === 'box' && finishes.has(color)) shape = 'wood'
    const parts = batches.get(shape) ?? []
    parts.push({ color, matrix })
    batches.set(shape, parts)
  }

  function lantern(x: number, y: number, z: number) {
    box(iron, x, y, z, 0.127, 0.378, 0.091)
    box(iron, x, y + 0.155, z + 0.095, 0.056, 0.053, 0.191)
    box(0xffda80, x, y, z + 0.166, 0.173, 0.245, 0.173, 0, 0, 'bulb')
    for (const s of sides) {
      box(iron, x, y + 0.13 * s, z + 0.166, 0.226, 0.035, 0.226, 0, 0, 'disc')
      box(
        0xb58644,
        x,
        y + 0.097 * s,
        z + 0.166,
        0.185,
        0.013,
        0.185,
        0,
        0,
        'disc'
      )
      for (const t of sides)
        box(iron, x + s * 0.063, y, z + 0.166 + t * 0.063, 0.018, 0.251, 0.018)
    }
    box(iron, x, y + 0.186, z + 0.166, 0.29, 0.088, 0.29, 0, 0, 'hood')
    box(0xc28645, x, y + 0.244, z + 0.166, 0.058, 0.043, 0.058, 0, 0, 'disc')
    box(iron, x, y - 0.174, z + 0.166, 0.149, 0.058, 0.149, 0, 0, 'disc')
  }

  function windowFrame(
    width: number,
    base: number,
    height: number,
    columns: number
  ) {
    box(0xffffff, 0, base + height / 2, 0, width, height, 0.009, 0, 0, 'glass')
    box(walnut, 0, base - 0.077, 0.037, width + 0.32, 0.067, 0.34)
    box(walnut, 0, base + height + 0.081, 0.063, width + 0.37, 0.06, 0.29)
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
    const paint = workshop ? 0x465558 : 0x984e3b
    const cap = workshop ? 0x57666a : 0xb5634d
    for (const s of sides) {
      box(walnut, (s * run) / 2, y - 0.1, -3, length, 0.13, 7.04, -s * pitch)
      box(
        paint,
        (s * run) / 2,
        y,
        -3,
        length,
        0.13,
        7.12,
        -s * pitch,
        0,
        'roof'
      )
      for (let i = 0; i <= 14; i++) {
        box(
          cap,
          (s * run) / 2,
          y + 0.085,
          i * 0.5 - 6.5,
          length,
          0.045,
          0.023,
          -s * pitch,
          0,
          'roof'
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
      const gutter = eaves - 0.44 * Math.tan(pitch) - 0.09
      box(walnut, s * run, gutter, -3, 0.12, 0.23, 7.22)
      box(
        iron,
        s * (run + 0.093),
        gutter - 0.01,
        -3,
        0.152,
        7.29,
        0.152,
        0,
        quarter,
        'disc'
      )
      box(
        0x726255,
        s * (run + 0.158),
        gutter + 0.028,
        -3,
        0.033,
        7.29,
        0.033,
        0,
        quarter,
        'disc'
      )
      const pipe = s * (half + 0.117)
      box(
        iron,
        pipe,
        (gutter - 0.18) / 2,
        -0.28,
        0.097,
        gutter - 0.38,
        0.097,
        0,
        0,
        'disc'
      )
      box(
        iron,
        pipe + s * 0.205,
        gutter - 0.205,
        -0.28,
        0.097,
        0.574,
        0.097,
        -s * 0.83,
        0,
        'disc'
      )
      box(
        iron,
        pipe + s * 0.07,
        0.145,
        -0.28,
        0.099,
        0.23,
        0.099,
        s * 0.76,
        0,
        'disc'
      )
      for (const h of [0.36, 1.57, gutter - 0.47]) {
        box(0x92694a, pipe, h, -0.28, 0.118, 0.045, 0.118, 0, 0, 'disc')
      }
      for (let i = 0; i < 10; i++) {
        const z = 0.51 - i * 0.78
        box(
          0x665146,
          s * (run + 0.093),
          gutter - 0.01,
          z,
          0.167,
          0.034,
          0.167,
          0,
          quarter,
          'disc'
        )
        box(
          walnut,
          s * (half + 0.18),
          gutter - 0.15,
          z,
          0.52,
          0.13,
          0.086,
          -s * pitch
        )
      }
      // The purlins project just past the face of the bargeboard.
      for (const fraction of [0.34, 0.79]) {
        const x = fraction * run
        const y = eaves + rise - x * Math.tan(pitch) - 0.277
        box(walnut, s * x, y, -3, 0.163, 0.195, 7.48)
        box(iron, s * x, y, 0.747, 0.055, 0.017, 0.055, 0, quarter, 'disc')
      }
    }
    box(cap, 0, eaves + rise + 0.06, -3, 0.188, 7.38, 0.188, 0, quarter, 'disc')
  }

  function shell(
    half: number,
    eaves: number,
    rise: number,
    entry: number,
    workshop: boolean
  ) {
    const base = workshop ? 0x86512e : 0x2c5248
    const trim = workshop ? walnut : chalk
    const palette = workshop
      ? [0xbc8753, 0xc28a57, 0xbe8451]
      : [0x517062, 0x526e60, 0x4e6a5d]
    const doorTop = workshop ? 2.72 : 2.35
    if (workshop) {
      box(0xaba497, 0, 0.026, -3, half * 2, 0.1, 6, 0, 0, 'slab')
    } else {
      for (let i = 0; i < 24; i++) {
        box(
          [0x99613c, 0xae7447, 0xa46b42][i % 3],
          0,
          0.026,
          -0.125 - i * 0.25,
          half * 2,
          0.1,
          0.247
        )
      }
    }
    block(0, -5.93, half * 2, 0.18)
    box(base, 0, eaves / 2, -5.93, half * 2, eaves, 0.16)
    for (const s of sides) {
      const wallWidth = half - entry / 2
      const x = s * (half - wallWidth / 2)
      block(x, -0.07, wallWidth, 0.19)
      if (workshop) {
        box(base, x, eaves / 2, -0.07, wallWidth, eaves, 0.17)
        for (let i = 0; i < 10; i++) {
          box(
            palette[i % 3],
            x + ((i - 4.5) * wallWidth) / 10,
            eaves / 2,
            0.023,
            wallWidth / 10 - 0.007,
            eaves,
            0.025
          )
        }
      } else {
        const pane = 1.46
        // Louvered shutters tucked behind the window boxes.
        for (const d of sides) {
          const ax = x + d * 0.99
          box(walnut, ax, 1.64, 0.071, 0.339, 1.29, 0.06)
          for (let i = 0; i < 14; i++)
            box(oak, ax, 1.12 + i * 0.08, 0.116, 0.26, 0.082, 0.028, 0, -0.4)
          for (const t of sides) {
            box(oak, ax + t * 0.147, 1.64, 0.111, 0.049, 1.3, 0.093)
            box(oak, ax, 1.64 + t * 0.603, 0.108, 0.34, 0.097, 0.083)
            box(iron, ax - d * 0.05, 1.64 + t * 0.54, 0.16, 0.22, 0.042, 0.016)
          }
        }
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
        const rows = Math.round(eaves / 0.18)
        const pitch = eaves / rows
        for (let i = 0; i < rows; i++) {
          const y = (i + 0.5) * pitch
          const paint = palette[i % 3]
          if (y > 0.98 && y < 2.38) {
            for (const d of sides)
              box(
                paint,
                d * 2.25,
                y,
                0.084,
                1.5,
                pitch - 0.007,
                0.027,
                0,
                -0.085
              )
          } else box(paint, 0, y, 0.084, 6, pitch - 0.007, 0.027, 0, -0.085)
        }
        box(walnut, 0, 0.17, 0, 6, 0.23, 0.256)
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
          rise / count + 0.001,
          0.18,
          0,
          z < -3 ? 0.06 : -0.06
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
    box(0x954a37, 0, 2.61, 0.72, 3.42, 0.13, 1.57, 0, 0.25)
    box(chalk, 0, 2.39, 1.48, 3.44, 0.15, 0.12)
    for (let i = -3; i <= 3; i++) {
      box(0xb85b40, i * 0.5, 2.69, 0.72, 0.055, 0.04, 1.61, 0, 0.25)
    }
    box(walnut, 0, 3.83, 0.09, 1.4, 0.18, 1.4, 0, quarter, 'disc')
    box(chalk, 0, 3.83, 0.18, 1.26, 0.11, 1.26, 0, quarter, 'disc')
    box(0xefb461, 0, 3.83, 0.244, 1.06, 0.02, 1.06, 0, quarter, 'bulb')
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4
      box(
        walnut,
        0.399 * Math.cos(a),
        3.83 + 0.399 * Math.sin(a),
        0.268,
        0.264,
        0.031,
        0.025,
        a
      )
    }
    box(walnut, 0, 3.83, 0.27, 1.06, 1.06, 1.06, 0, 0, 'ring')
    box(walnut, 0, 3.83, 0.27, 0.54, 0.54, 0.92, 0, 0, 'ring')
    box(0xce9a58, 0, 3.83, 0.257, 0.47, 0.017, 0.47, 0, quarter, 'bulb')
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
    box(0xffffff,0,0.09,-3.28,3.14,0.024,2.63,0,0,'rug')
    for(const s of sides) for(let i=0;i<53;i++)
      box(0xf4d9a5,s*1.61,0.087,-4.55+i*0.049,0.12,0.014,0.023)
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
    // The animated flames and logs are fitted in homestead.ts.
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
    const brass = 0xe4ac55, cream = 0xffebc6, teal = 0x246061
    // Paneled bed with turned finials, a folded sheet and patchwork cover.
    at(-2.46,-4.51,0,()=>{
      block(0,0,1.68,2.6)
      box(walnut,0,0.369,0,1.57,0.25,2.42)
      box(oak,0,0.466,0,1.63,0.066,2.46)
      for(const s of sides) {
        const h = s<0 ? 1.23 : 0.5
        for(const x of [-0.77,0.77]){
          box(walnut,x,0.076+h/2,s*1.21,0.118,h,0.118)
          box(honey,x,h+0.026,s*1.21,0.145,0.045,0.145)
          box(brass,x,h+0.104,s*1.21,0.118,0.118,0.118,0,0,'soft')
        }
        box(oak,0,h*0.5+0.173,s*1.21,1.45,h-0.22,0.09)
        box(walnut,0,h+0.025,s*1.21,1.5,0.082,0.14)
        box(cream,s*0.365,0.84,-0.825,0.716,0.265,0.53,s*0.05,0.29,'soft')
      }
      for(let i=-4;i<=4;i++)
        box(honey,i*0.151,1.009,-1.156,0.125,0.323,0.034)
      box(cream,0,0.596,0,1.54,0.26,2.34,0,0,'welt')
      box(0xb34a32,0,0.699,0.33,1.638,0.226,1.704,0,0,'welt')
      box(0xffffff,0,0.812,0.36,1.55,0.009,1.53,0,0,'quilt')
      box(cream,0,0.811,-0.453,1.65,0.092,0.25,0,0,'soft')
      box(teal,0,0.857,-0.422,1.55,0.009,0.027)
    })

    // Window writing desk with a leather blotter and open field journal.
    at(-2.33,-0.63,Math.PI,()=>{
      block(0,0,1.65,0.75)
      block(0,0.54,0.52,0.52)
      for(const s of sides){
        for(const d of sides){
          box(walnut,s*0.704,0.436,d*0.278,0.084,0.72,0.084)
          box(oak,s*0.155,0.279,0.54+d*0.155,0.055,0.406,0.055)
        }
        box(oak,s*0.33,0.723,0,0.647,0.134,0.61)
        box(brass,s*0.33,0.723,0.323,0.063,0.052,0.047,0,0,'soft')
      }
      box(walnut,0,0.818,0,1.65,0.072,0.75,0,0,'welt')
      box(teal,0,0.858,0.038,0.89,0.009,0.543)
      box(walnut,0,0.47,0.54,0.485,0.064,0.485,0,0,'disc')
      box(0xbb5035,0,0.53,0.54,0.476,0.096,0.476,0,0,'soft')
      box(0x763a2a,0,0.871,0.064,0.47,0.017,0.31)
      for(const s of sides){
        box(cream,s*0.113,0.891,0.064,0.218,0.026,0.294)
        for(let i=0;i<8;i++)
          box(0x826652,s*0.11,0.905,-0.043+i*0.03,i%3?0.166:0.124,0.002,0.005)
      }
      box(brass,0.31,0.871,0.05,0.017,0.017,0.196,0,quarter,'disc')
      box(teal,-0.596,0.935,-0.126,0.135,0.162,0.135,0,0,'disc')
      box(dark,-0.596,1.016,-0.126,0.114,0.003,0.114,0,0,'disc')
      box(teal,-0.515,0.936,-0.126,0.105,0.106,0.26,0,0,'ring')
    })

    // Library with recessed shelves, gilt spines and two lower drawers.
    at(2.35,-5.5,0,()=>{
      block(0,0,1.86,0.67)
      box(0x442824,0,1.24,-0.252,1.7,2.31,0.07)
      for(const s of sides){
        box(walnut,s*0.823,1.23,0,0.103,2.29,0.537)
        box(oak,s*0.383,0.326,0,0.748,0.352,0.53)
        box(walnut,s*0.383,0.326,0.27,0.648,0.249,0.025)
        box(brass,s*0.383,0.326,0.31,0.085,0.085,0.067,0,0,'soft')
      }
      for(const y of [0.12,2.36]){
        box(walnut,0,y,0,1.86,0.087,0.628)
        box(honey,0,y+0.055,0,1.79,0.028,0.56)
      }
      for(let r=0;r<4;r++){
        const y=0.54+r*0.45
        box(oak,0,y,0,1.74,0.06,0.548)
        for(let i=0;i<12;i++){
          const h=0.277+0.086*Math.sin(i*3.7+r*5)
          const x=-0.692+i*0.125
          const color=[teal,red,honey,0x783932,0x315063,chalk,0x607551][(i+3*r)%7]
          box(color,x,y+0.03+h/2,0.061,0.119,h,0.326,0,0,'welt')
          for(const t of [0.052,h-0.001])
            box(brass,x,y+t,0.225,0.104,0.012,0.005)
        }
      }
    })

    // Two-seat settee faces the rug. Local +Z points into the room.
    at(2.715,-1.725,-quarter,()=>{
      block(0,0,2.38,1.115)
      for(const s of sides){
        for(const z of [-0.36,0.36])
          box(walnut,s*0.988,0.186,z,0.095,0.22,0.095,s*-0.12)
        box(teal,s*1.064,0.57,0,0.25,0.64,1.092,0,0,'soft')
        box(0x387c73,s*0.468,0.521,0.11,0.933,0.237,0.901,0,0,'soft')
        box(0x316e69,s*0.468,0.883,-0.292,0.932,0.759,0.345,0,-0.153,'soft')
        for(const x of [-0.19,0.19])
          box(teal,s*0.468+x,0.992,-0.136,0.054,0.054,0.034,0,0,'soft')
        box(s<0 ? 0xe9a042 : 0xcc5737,s*0.667,0.86,0.087,0.485,0.485,0.224,-s*0.22,-0.29,'soft')
      }
      box(walnut,0,0.263,0,2.31,0.075,1.031)
      box(teal,0,0.355,0,2.32,0.163,1.069,0,0,'welt')
      box(teal,0,0.783,-0.457,2.32,0.925,0.195,0,0,'welt')
    })
    at(2.75,-3.51,0,()=>{
      block(0,0,0.79,0.79)
      box(walnut,0,0.125,0,0.51,0.098,0.51,0,0,'disc')
      box(oak,0,0.398,0,0.16,0.49,0.16,0,0,'disc')
      box(brass,0,0.596,0,0.235,0.056,0.235,0,0,'disc')
      box(oak,0,0.68,0,0.786,0.104,0.786,0,0,'disc')
      box(walnut,0.105,0.773,-0.09,0.291,0.082,0.291,0,0,'disc')
      box(brass,0.105,1.023,-0.09,0.043,0.46,0.043,0,0,'disc')
      box(0xffd18b,0.105,1.305,-0.09,0.548,0.362,0.548,0,0,'shade')
      for(const [y,d] of [[1.129,0.55],[1.484,0.355]])
        box(brass,0.105,y,-0.09,d,0.021,d,0,0,'disc')
      box(teal,-0.163,0.759,0.122,0.235,0.054,0.294)
      box(cream,-0.163,0.76,0.13,0.239,0.034,0.28)
    })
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
    const y = 3.49
    box(walnut, 0, y, 0.225, 4.2, 0.9, 0.21)
    const plaque = workshopSign()
    plaque.position.set(0, y, 0.333)
    plaque.applyMatrix4(frame)
    scene.add(plaque)
    for (const s of sides) {
      box(oak, 0, y + s * 0.42, 0.326, 4.23, 0.061, 0.078)
      const x = s * 1.934
      box(iron, x, y, 0.369, 0.115, 0.91, 0.024)
      for (const t of sides) {
        box(iron, x, y + t * 0.28, 0.38, 0.123, 0.123, 0.02, Math.PI / 4)
        box(0xbb8750, x, y + t * 0.28, 0.397, 0.061, 0.026, 0.061, 0, quarter, 'disc')
      }
    }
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
      lantern(s * 1.95, 2.17, -5.71)
    }
    // Swivelling vice with a sliding tommy bar.
    box(iron, -1.39, 1.145, -4.956, 0.39, 0.05, 0.39, 0, 0, 'disc')
    box(0x31577b, -1.39, 1.19, -4.956, 0.333, 0.06, 0.333, 0, 0, 'disc')
    box(0x35608a, -1.39, 1.262, -4.932, 0.238, 0.134, 0.437)
    for (const t of sides) {
      const z = -4.938 + t * 0.1255
      box(0x35608a, -1.39, 1.349, z, 0.235, 0.163, 0.107)
      box(0x31577b, -1.39, 1.424, z, 0.369, 0.078, 0.134)
      box(steel, -1.39, 1.428, z - t * 0.067, 0.374, 0.064, 0.022)
      box(
        steel,
        -1.39 + 0.085 * t,
        1.278 - 0.143 * t,
        -4.627,
        0.037,
        0.043,
        0.037,
        0.54,
        0,
        'disc'
      )
    }
    box(iron, -1.39, 1.278, -4.683, 0.116, 0.154, 0.116, 0, quarter, 'disc')
    box(steel, -1.39, 1.278, -4.627, 0.023, 0.342, 0.023, 0.54, 0, 'disc')
    box(red, 1.04, 0.52, -5.18, 1.31, 0.78, 0.78)
    for (let row = 0; row < 4; row++) {
      box(iron, 1.04, 0.31 + row * 0.16, -4.77, 1.14, 0.07, 0.03)
      box(steel, 1.04, 0.32 + row * 0.16, -4.75, 0.78, 0.025, 0.03)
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
          i % 2 ? 0x294f49 : 0x2d544d,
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
      for (const d of sides) {
        const roller = x + d * 0.6
        box(iron, roller, 2.99, 0.327, 0.187, 0.076, 0.187, 0, quarter, 'disc')
        box(
          0xcc9956,
          roller,
          2.99,
          0.374,
          0.056,
          0.023,
          0.056,
          0,
          quarter,
          'disc'
        )
        box(iron, roller, 2.81, 0.32, 0.084, 0.376, 0.059)
        for (const j of sides) {
          box(iron, x + d * 0.705, 1.42 + j * 1.144, 0.297, 0.265, 0.11, 0.024)
          for (const k of sides)
            box(
              0xd7ab6c,
              x + d * 0.705 + k * 0.083,
              1.42 + j * 1.144,
              0.314,
              0.035,
              0.021,
              0.035,
              0,
              quarter,
              'disc'
            )
        }
      }
      for (const t of sides)
        box(iron, x - s * 0.66, 1.3 + t * 0.177, 0.299, 0.089, 0.073, 0.17)
      box(iron, x - s * 0.66, 1.3, 0.388, 0.053, 0.436, 0.053, 0, 0, 'disc')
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
    const lit = shape !== 'lamp' && shape !== 'bulb' && shape !== 'glass'
    const mesh = new THREE.InstancedMesh(
      shapes[shape],
      shape === 'rug' || shape === 'quilt' ? weave(shape === 'quilt') : shape === 'shade' ? new THREE.MeshBasicMaterial() : shape === 'wood'
        ? cedar()
        : shape === 'glass'
          ? glazing()
          : shape === 'slab'
            ? concrete()
            : shape === 'roof'
              ? new THREE.MeshStandardMaterial({
                  roughness: 0.56,
                  metalness: 0.12,
                })
              : lit
                ? new THREE.MeshLambertMaterial()
                : new THREE.MeshBasicMaterial(),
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
