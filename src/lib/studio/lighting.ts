// Each softbox faces the origin. The first panel is the key light sampled
// directly by the path tracer. Both renderers use the same HDR environment.
type Panel = readonly [
  x: number,
  y: number,
  z: number,
  width: number,
  height: number,
  radiance: number,
]

export const lighting = {
  Directional: [
    [-0.02, 0.55, -0.91, 1.53, 0.78, 4.54],
    [-0.8, 0.46, -0.44, 0.78, 1.6, 1.44],
    [0.43, 0.15, 1, 0.34, 1.15, 1.65],
    [1, 0.14, 0.34, 0.31, 1.4, 1.2],
    [-1, 0.18, 0.34, 0.19, 1.4, 1.6],
    [-0.3, 0.12, 1, 0.31, 1.18, 0.86],
  ],
  'Soft Fill': [
    [0.15, 1, -0.1, 2.4, 2.3, 0.76],
    [-1, 0.1, 0.4, 0.52, 3, 2.7],
    [-1, 0.12, -0.32, 0.09, 3, 5],
    [-0.12, 0.1, -1, 0.09, 3, 2.4],
    [0.48, 0.1, -1, 0.25, 3, 3.6],
    [1, 0.2, -0.45, 0.86, 3, 0.46],
    [1, 0.25, 0.32, 0.16, 3, 4],
    [0.65, 0.18, 1, 0.32, 3, 0.7],
    [-0.1, 0.1, 1, 0.12, 3, 4],
    [-0.5, 0.25, 1, 0.32, 3, 0.53],
    [-0.1, -1, 0, 2.3, 2.2, 0.22],
  ],
  'Side Light': [
    [-0.91, 0.57, 0.26, 1.24, 0.66, 6.49],
    [-0.06, 0.46, 0.94, 0.72, 1.2, 1.21],
    [1, 0.15, -0.41, 0.34, 1.1, 1.67],
    [0.41, 0.24, -1, 0.51, 1.33, 1.2],
    [0.39, 0.14, 1, 0.27, 1.4, 1.65],
    [1, 0.2, 0.44, 0.44, 1.15, 0.65],
  ],
  Softbox: [
    [-0.85, 0.87, 0.15, 1.55, 1.95, 3.35],
    [0.61, 0.45, 0.8, 2.8, 1.58, 0.95],
    [-0.1, 0.38, -1, 2.42, 1.08, 1.62],
  ],
} as const satisfies Record<string, readonly Panel[]>
export type Lighting = keyof typeof lighting

// Broad, feathered panels give small glossy fillets one continuous highlight.
export function studioLighting(preset: Lighting) {
  const panels = lighting[preset]
  return preset === 'Softbox'
    ? { panels, ambient: [0.103, 0.113, 0.134], feather: 0.08 }
    : { panels, ambient: [0.058, 0.065, 0.08], feather: 0 }
}
