import {
  type Placement,
  printSize,
  upright,
  validPlacement,
} from '@src/lib/printing/orientation'
import { maxStlBytes } from '@src/lib/printing/print'

/** Only a single binary, millimetre STL exported by the active scene enters Orca. */
export function bounds(
  bytes: Uint8Array,
  centerOnBed = false,
  placement: Placement = { frame: upright, scale: 100 }
) {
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
  if (!centerOnBed) return size
  if (!validPlacement(placement))
    return new Error('Invalid plate orientation or scale.')
  // Only touch the worker's copy. Rotate normals and vertices together,
  // preserve winding and drop the transformed minimum Z onto the plate.
  const dims = printSize(size, placement)
  const center = max.map((v, i) => (v + min[i]) / 2)
  const indices = placement.frame.map((axis) => Math.abs(axis) - 1)
  const signs = placement.frame.map(Math.sign)
  const values = [0, 0, 0]
  for (let start = 84; start < bytes.length; start += 50) {
    for (let j = 0; j < 4; j++) {
      const address = start + j * 12
      for (let i = 0; i < 3; i++) {
        const value = view.getFloat32(address + i * 4, true)
        values[i] =
          j === 0 ? value : ((value - center[i]) * placement.scale) / 100
      }
      for (let i = 0; i < 3; i++) {
        const value =
          signs[i] * values[indices[i]] + (i === 2 && j !== 0 ? dims[2] / 2 : 0)
        view.setFloat32(address + i * 4, value, true)
      }
    }
  }
  return dims
}
