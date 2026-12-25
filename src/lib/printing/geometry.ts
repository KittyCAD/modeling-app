import { maxStlBytes } from '@src/lib/printing/print'

/** Only a single binary, millimetre STL exported by the active scene enters Orca. */
export function bounds(bytes: Uint8Array, centerOnBed = false) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (
    bytes.length < 134 ||
    bytes.length > maxStlBytes ||
    84 + view.getUint32(80, true) * 50 !== bytes.length
  )
    return new Error(
      'The part needs a valid binary STL up to 50 MB. Try reducing the model detail.'
    )
  const min = [Infinity, Infinity, Infinity]
  const max = [-Infinity, -Infinity, -Infinity]
  for (let start = 84; start < bytes.length; start += 50) {
    for (let offset = 0; offset < 12; offset++) {
      const value = view.getFloat32(start + offset * 4, true)
      if (!Number.isFinite(value))
        return new Error('Invalid coordinates in this part.')
      if (offset < 3) continue
      const axis = offset % 3
      min[axis] = Math.min(min[axis], value)
      max[axis] = Math.max(max[axis], value)
    }
  }
  const size = max.map((v, i) => v - min[i])
  if (!size.every((v) => v > 0 && v <= 1000)) {
    return new Error('Select a solid part that fits the printer.')
  }
  if (centerOnBed) {
    // Only the worker-owned copy is translated. Preserve normals and winding.
    const offset = [(max[0] + min[0]) / 2, (max[1] + min[1]) / 2, min[2]]
    for (let start = 84; start < bytes.length; start += 50) {
      for (let i = 0; i < 9; i++) {
        const address = start + 12 + i * 4
        view.setFloat32(
          address,
          view.getFloat32(address, true) - offset[i % 3],
          true
        )
      }
    }
  }
  return size
}
