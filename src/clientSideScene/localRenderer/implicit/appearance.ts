import { isArray } from '@src/lib/utils'
import { SRGBColorSpace } from 'three'
import type { MeshStandardNodeMaterial } from 'three/webgpu'

export type FieldMaterial = {
  baseColor: [number, number, number]
  metalness: number
  roughness: number
}

export function parseFieldMaterial(input: unknown): FieldMaterial | undefined {
  if (input === undefined) return
  const value = input as { [key: string]: unknown } | null
  const component = (v: unknown): v is number =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1
  if (
    !value ||
    !isArray(value.baseColor) ||
    value.baseColor.length !== 3 ||
    !value.baseColor.every(component) ||
    !component(value.metalness) ||
    !component(value.roughness)
  ) {
    // The field decoder rejects the whole packet on invalid display metadata.
    // eslint-disable-next-line suggest-no-throw/suggest-no-throw
    throw Error('Invalid field material')
  }
  return {
    baseColor: [value.baseColor[0], value.baseColor[1], value.baseColor[2]],
    metalness: value.metalness,
    roughness: value.roughness,
  }
}

export function applyFieldMaterial(
  material: MeshStandardNodeMaterial,
  style?: FieldMaterial
) {
  if (style) {
    material.color.setRGB(...style.baseColor, SRGBColorSpace)
    material.metalness = style.metalness
    material.roughness = style.roughness
  } else {
    material.color.set('#9da7b0')
    material.metalness = 0
    material.roughness = 1
  }
}
