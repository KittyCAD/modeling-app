import { triTable } from 'three/addons/objects/MarchingCubes.js'

// For a negative-inside field in our right-handed grid, the library's
// triangle order points into the solid. Reverse each triangle once so both
// polygonizers expose the exterior as the front face. The Y-up conversion
// (x, z, -y) preserves this winding.
export const outwardTriangles = triTable.slice()
for (let row = 0; row < outwardTriangles.length; row += 16) {
  for (let i = row; outwardTriangles[i] >= 0; i += 3) {
    const second = outwardTriangles[i + 1]
    outwardTriangles[i + 1] = outwardTriangles[i + 2]
    outwardTriangles[i + 2] = second
  }
}
