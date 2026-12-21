import type { Lighting } from '@src/lib/studio/lighting'
import { Color, type Material } from 'three'
import {
  MeshPhysicalNodeMaterial,
  MeshStandardNodeMaterial,
} from 'three/webgpu'

// Leave a small clearance under the lowest point for contact shadows.
export const floorGap = 0.004

// Linear scene colors before the renderer's neutral tone mapping.
export const backgrounds = {
  'Soft white': new Color(1.32, 1.32, 1.32),
  'Light gray': new Color(0.52, 0.54, 0.57),
  'Warm beige': new Color(0.82, 0.72, 0.6),
  'Slate blue': new Color(0.088, 0.125, 0.19),
  Charcoal: new Color(0.058, 0.062, 0.07),
  Transparent: null,
}

export const finishes = {
  'Machined aluminum': {
    color: new Color(0.9, 0.9, 0.9),
    metalness: 0.92,
    roughness: 0.235,
    opacity: 1,
  },
  'Polished steel': {
    color: new Color(0.56, 0.575, 0.59),
    metalness: 1,
    roughness: 0.14,
    opacity: 1,
  },
  Brass: {
    color: new Color(0.9, 0.62, 0.26),
    metalness: 1,
    roughness: 0.25,
    opacity: 1,
  },
  Copper: {
    color: new Color(0.955, 0.575, 0.425),
    metalness: 1,
    roughness: 0.27,
    opacity: 1,
  },
  'Matte plastic': {
    color: new Color(0.4, 0.43, 0.47),
    metalness: 0,
    roughness: 0.55,
    opacity: 1,
  },
  'Tinted glass': {
    color: new Color(0.045, 0.23, 0.315),
    metalness: 0,
    roughness: 0.085,
    opacity: 0.46,
  },
}

export type Appearance = {
  lighting: Lighting
  background: keyof typeof backgrounds
  material: keyof typeof finishes
}

export const defaultAppearance: Appearance = {
  lighting: 'Directional',
  background: 'Soft white',
  material: 'Machined aluminum',
}

export function isUnstyled(source: Material | Material[]) {
  if (!(source instanceof MeshStandardNodeMaterial)) return false
  // The engine's unstyled gray has roughness 0.7 in visual exports and 1
  // in older GLBs. Leave authored colors and finishes intact.
  const { r, g, b } = source.color
  return (
    r === 0.9 &&
    g === 0.9 &&
    b === 0.9 &&
    source.metalness === 1 &&
    (source.roughness === 0.7 || source.roughness === 1) &&
    source.opacity === 1 &&
    !source.transparent &&
    !(source instanceof MeshPhysicalNodeMaterial) &&
    !source.vertexColors &&
    !source.map &&
    !source.normalMap &&
    !source.emissiveMap &&
    source.emissive.getHex() === 0 &&
    !source.metalnessMap &&
    !source.roughnessMap
  )
}

export function studioFinish(
  source: MeshStandardNodeMaterial,
  preset: Appearance['material']
) {
  return isUnstyled(source) ? finishes[preset] : source
}
