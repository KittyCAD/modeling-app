import { workshopStorage } from '@src/lib/playground/workshopStorage'

export type ShopPart = (
  color: number,
  x: number,
  y: number,
  z: number,
  width: number,
  height: number,
  depth: number,
  roll?: number,
  tilt?: number,
  shape?: 'box' | 'disc' | 'bulb'
) => void

const iron = 0x243139
const green = 0x235054
const brass = 0xe5aa59
const oak = 0xac744a
const maple = 0xdaa366
const walnut = 0x72492f
const sides = [-1, 1]
const quarter = Math.PI / 2

// All parts share the building's instanced batches and local coordinates.
export function workshopInterior(
  box: ShopPart,
  lantern: (x: number, y: number, z: number) => void
) {
  const pin = (x: number, y: number, z: number, diameter = 0.032) =>
    box(brass, x, y, z, diameter, 0.012, diameter, 0, quarter, 'disc')

  // Tongue-and-groove boards behind the bench, with a painted lower wall.
  for (let i = -15; i <= 15; i++) {
    box(
      [0x99613c, 0xae7447, 0xa46b42, 0x99613c, oak][(i + 15) % 5],
      i * 0.218,
      2.05,
      -5.839,
      0.213,
      2.29,
      0.036
    )
    box(i % 2 ? 0x294f49 : 0x2d544d, i * 0.218, 0.5, -5.835, 0.214, 0.84, 0.041)
  }
  box(walnut, 0, 0.18, -5.78, 6.76, 0.2, 0.11)
  box(oak, 0, 0.93, -5.79, 6.76, 0.1, 0.125)
  for (const s of sides) {
    const post = s * 2.17
    box(walnut, post, 1.65, -5.74, 0.18, 3.16, 0.17)
    box(iron, post, 3.01, -5.64, 0.2, 0.24, 0.04)
    pin(post, 3.05, -5.613, 0.046)
    pin(post, 2.96, -5.613, 0.046)
    box(0x294f49, 3.333 * s, 0.563, -3, 0.05, 0.78, 5.7)
    for (let i = 0; i < 15; i++)
      box(0x2d544d, 3.302 * s, 0.57, -0.34 - i * 0.38, 0.032, 0.76, 0.036)
    box(maple, 3.3 * s, 0.948, -3, 0.115, 0.065, 5.74)
    box(walnut, 3.3 * s, 0.182, -3, 0.112, 0.18, 5.74)
    box(walnut, s * 3.309, 2.852, -4.76, 0.104, 0.628, 0.184)
    box(oak, s * 3.012, 2.903, -4.76, 0.8, 0.126, 0.15, (-s * Math.PI) / 4)
    box(iron, s * 3.215, 3.2, -4.76, 0.17, 0.208, 0.214)
    pin(s * 3.215, 3.2, -4.646, 0.07)
    lantern(post, 2.095, -5.622)
    box(0x294f49, 2.61 * s, 0.563, -0.169, 1.4, 0.78, 0.05)
    for (let i = 0; i < 4; i++)
      box(0x2d544d, (2.06 + i * 0.36) * s, 0.57, -0.204, 0.036, 0.76, 0.032)
    box(maple, 2.61 * s, 0.948, -0.19, 1.4, 0.065, 0.115)
    box(walnut, 2.61 * s, 0.182, -0.19, 1.4, 0.18, 0.112)
    box(oak, 1.86 * s, 1.39, -0.183, 0.162, 2.64, 0.108)
    box(iron, 1.86 * s, 2.686, -0.265, 0.201, 0.215, 0.046)
    box(brass, 1.86 * s, 2.686, -0.294, 0.055, 0.016, 0.055, 0, quarter, 'disc')
  }
  box(oak, 0, 2.716, -0.201, 4.037, 0.116, 0.112)
  for (const z of [-1.24, -4.76]) {
    box(brass, 0, 2.973, z, 0.116, 0.13, 0.116, 0, 0, 'disc')
    box(green, 0, 2.925, z, 0.393, 0.114, 0.393, 0, 0, 'disc')
    box(brass, 0, 2.877, z, 0.576, 0.018, 0.576, 0, 0, 'disc')
  }

  // Exposed end grain, a timber stretcher and steel shoes at the slab.
  box(walnut, 0, 0.998, -5.28, 4.16, 0.144, 1.04)
  box(maple, 0, 1.08, -5.28, 4.25, 0.08, 1.1)
  box(oak, 0, 0.41, -5.62, 3.74, 0.135, 0.13)
  box(iron, 0, 0.927, -4.772, 4.12, 0.024, 0.045)
  for (const s of sides) {
    for (const z of [-5.65, -4.938]) {
      box(oak, s * 1.874, 0.516, z, 0.188, 0.879, 0.188)
      box(iron, s * 1.874, 0.154, z, 0.202, 0.156, 0.202)
    }
    box(iron, s * 1.874, 0.922, -4.818, 0.208, 0.238, 0.06)
    box(iron, s * 2.02, 0.986, -4.759, 0.132, 0.124, 0.035)
    pin(s * 1.874, 0.846, -4.78, 0.044)
    pin(s * 2.02, 0.986, -4.735, 0.044)
    box(walnut, s * 1.97, 1.08, -4.726, 0.025, 0.079, 0.011)
  }

  // Recessed tool chest with pulled drawer fronts.
  box(iron, 1.03, 0.476, -5.242, 1.37, 0.805, 0.84)
  box(green, 1.03, 0.868, -5.242, 1.414, 0.064, 0.895)
  for (let i = 0; i < 4; i++) {
    const y = 0.257 + i * 0.161
    box(i % 2 ? 0x346060 : 0x3b6968, 1.03, y, -4.798, 1.282, 0.148, 0.048)
    box(iron, 1.03, y + 0.012, -4.769, 0.63, 0.046, 0.022)
    box(brass, 1.03, y + 0.033, -4.748, 0.642, 0.027, 0.055)
    box(iron, 1.505, y, -4.77, 0.16, 0.06, 0.014)
    box(0xe6ce96, 1.505, y, -4.76, 0.134, 0.034, 0.01)
  }

  // Raised rim around the tool wall, and the recessed task light.
  box(iron, 0, 1.964, -5.746, 3.995, 1.53, 0.118)
  box(0x315050, 0, 1.965, -5.68, 3.86, 1.402, 0.05)
  for (const s of sides) {
    box(oak, s * 1.966, 1.96, -5.673, 0.093, 1.512, 0.181)
    box(0x946132, s * 1.908, 1.96, -5.602, 0.018, 1.448, 0.07)
    box(walnut, 0, 1.965 + s * 0.723, -5.655, 3.89, 0.063, 0.159)
    for (const y of [1.305, 2.61]) pin(s * 1.966, y, -5.575, 0.043)
  }
  box(green, 0, 2.723, -5.601, 4.074, 0.088, 0.391)
  box(brass, 0, 2.698, -5.402, 4.044, 0.014, 0.013)
  box(0xffe1a0, 0, 2.657, -5.493, 3.735, 0.042, 0.087, 0, 0, 'bulb')
  box(iron, 0, 2.056, -5.62, 1.679, 0.99, 0.072)
  for (const s of sides) {
    box(brass, s * 0.801, 2.056, -5.575, 0.012, 0.925, 0.021)
    box(brass, 0, 2.056 + s * 0.459, -5.575, 1.61, 0.012, 0.021)
    for (const t of sides) pin(s * 0.807, 2.056 + t * 0.464, -5.56, 0.031)
  }
  vise(box)
  workshopStorage(box)
}

function vise(box: ShopPart) {
  const x = -1.186
  const blue = 0x3b6982
  const steel = 0xabc0c1
  box(iron, x, 1.14, -5.021, 0.419, 0.04, 0.419, 0, 0, 'disc')
  box(blue, x, 1.182, -5.021, 0.348, 0.047, 0.348, 0, 0, 'disc')
  box(0x29465e, x, 1.253, -5.001, 0.268, 0.128, 0.464)
  for (const t of sides) {
    const z = -5 + t * 0.134
    box(blue, x, 1.343, z, 0.236, 0.162, 0.105)
    box(blue, x, 1.412, z, 0.384, 0.082, 0.131)
    box(steel, x, 1.427, z - t * 0.067, 0.387, 0.067, 0.024)
    box(
      iron,
      x + 0.145 * t,
      1.411,
      -4.797,
      0.027,
      0.012,
      0.027,
      0,
      quarter,
      'disc'
    )
    box(
      steel,
      x + 0.084 * t,
      1.262 - 0.141 * t,
      -4.666,
      0.041,
      0.041,
      0.041,
      0.54,
      0,
      'disc'
    )
  }
  box(iron, x, 1.262, -4.754, 0.151, 0.121, 0.151, 0, quarter, 'disc')
  box(brass, x, 1.262, -4.704, 0.133, 0.039, 0.133, 0, quarter, 'disc')
  box(steel, x, 1.262, -4.676, 0.088, 0.065, 0.088, 0, quarter, 'disc')
  box(steel, x, 1.262, -4.666, 0.024, 0.342, 0.024, 0.54, 0, 'disc')
}
