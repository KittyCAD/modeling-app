export type Model = 'X1 Carbon' | 'P1S'
const bed = { 'X1 Carbon': 256, P1S: 256 }
export const buildSize = (model: Model) => bed[model]

export type Estimate = {
  seconds: number
  grams: number
  length: number
  layers: number
  supportGrams: number
}

export const maxStlBytes = 50 * 1024 * 1024
