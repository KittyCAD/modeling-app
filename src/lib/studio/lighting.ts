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
} as const satisfies Record<string, readonly Panel[]>
export type Lighting = keyof typeof lighting
