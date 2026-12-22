import { sampleCpu } from './mesh-comparison-cpu.js'
import { outwardTriangles } from './mesh-triangles.js'

const corners = [
  [0, 0, 0],
  [1, 0, 0],
  [1, 1, 0],
  [0, 1, 0],
  [0, 0, 1],
  [1, 0, 1],
  [1, 1, 1],
  [0, 1, 1],
]
const edges = [
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 0],
  [4, 5],
  [5, 6],
  [6, 7],
  [7, 4],
  [0, 4],
  [1, 5],
  [2, 6],
  [3, 7],
]

self.onmessage = ({ data: { values: sampled, field, low, step, cells } }) => {
  const values = sampled ?? sampleCpu(field, { low, step, cells })
  const [nx, ny, nz] = cells
  const offsets = corners.map(([x, y, z]) => x + (nx + 1) * (y + (ny + 1) * z))
  const distances = new Float32Array(8)
  const output = []
  for (let z = 0; z < nz; z++) {
    for (let y = 0; y < ny; y++) {
      for (let x = 0; x < nx; x++) {
        const base = x + (nx + 1) * (y + (ny + 1) * z)
        let mask = 0
        for (let i = 0; i < 8; i++) {
          distances[i] = values[base + offsets[i]]
          if (distances[i] < 0) mask |= 1 << i
        }
        for (let i = mask * 16; outwardTriangles[i] >= 0; i++) {
          const [a, b] = edges[outwardTriangles[i]]
          const t = distances[a] / (distances[a] - distances[b])
          const position = [x, y, z].map((origin, axis) => {
            const u = corners[a][axis]
            const v = corners[b][axis]
            return (low[axis] + (origin + u + t * (v - u)) * step[axis]) / 1000
          })
          output.push(position[0], position[2], -position[1])
        }
      }
    }
  }
  const positions = Float32Array.from(output)
  self.postMessage(positions, [positions.buffer])
}
