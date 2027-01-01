export type Model = 'X1 Carbon' | 'P1S'
const bed = { 'X1 Carbon': 256, P1S: 256 }
export const buildSize = (model: Model) => bed[model]

// Both included machine profiles have a 256 mm square bed with 250 mm of printable height.
export const buildHeight = 250
export const nozzleOffsetY = 2
export const cutter = { x: 18, y: 28 }

export type Estimate = {
  seconds: number
  grams: number
  length: number
  layers: number
  supportGrams: number
}

export const maxStlBytes = 50 * 1024 * 1024
