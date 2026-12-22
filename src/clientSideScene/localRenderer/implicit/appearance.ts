import { isArray } from '@src/lib/utils'
import { DoubleSide, FrontSide } from 'three'
import type { MeshStandardNodeMaterial } from 'three/webgpu'

export type FieldMaterial = {
  baseColor: [number, number, number]
  metalness: number
  roughness: number
  opacity?: number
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
    !component(value.roughness) ||
    (value.opacity !== undefined && !component(value.opacity))
  ) {
    // The field decoder rejects the whole packet on invalid display metadata.
    // eslint-disable-next-line suggest-no-throw/suggest-no-throw
    throw Error('Invalid field material')
  }
  return {
    baseColor: [value.baseColor[0], value.baseColor[1], value.baseColor[2]],
    metalness: value.metalness,
    roughness: value.roughness,
    ...(value.opacity !== undefined && value.opacity !== 1
      ? { opacity: value.opacity }
      : {}),
  }
}

export function applyFieldMaterial(
  material: Pick<
    MeshStandardNodeMaterial,
    | 'color'
    | 'metalness'
    | 'roughness'
    | 'opacity'
    | 'transparent'
    | 'depthWrite'
  >,
  style?: FieldMaterial
) {
  material.opacity = style?.opacity ?? 1
  material.transparent = material.opacity < 1
  material.depthWrite = !material.transparent
  if (style) {
    // The native GLB exporter passes through the ModelingCmd RGB as linear
    // baseColorFactor. Field packets carry the same command RGB.
    material.color.setRGB(...style.baseColor)
    material.metalness = style.metalness
    material.roughness = style.roughness
  } else {
    // Match the Engine GLB exporter for an unstyled solid.
    material.color.setRGB(0.9, 0.9, 0.9)
    material.metalness = 1
    material.roughness = 0.7
  }
}

export function applyFieldMeshMaterial(
  material: Parameters<typeof applyFieldMaterial>[0] &
    Pick<MeshStandardNodeMaterial, 'side'>,
  style?: FieldMaterial
) {
  applyFieldMaterial(material, style)
  // A closed extracted mesh contributes its front surface once. The ray
  // preview has its own proxy-face policy and uses applyFieldMaterial directly.
  material.side = material.transparent ? FrontSide : DoubleSide
}
