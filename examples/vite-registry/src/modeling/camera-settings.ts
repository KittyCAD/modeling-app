import type { ChoiceSetting, ToggleSetting } from '../settings/contract.ts'
import type { createSettings } from '../settings/settings.ts'

const controlPresets = ['Zoo', 'Onshape', 'Trackpad Friendly', 'SolidWorks', 'NX', 'Creo', 'AutoCAD'] as const
export type CameraPreset = typeof controlPresets[number]
export type CameraProjection = 'orthographic' | 'perspective'
export type CameraOrbit = 'spherical' | 'trackball'

export interface CameraSettings {
  preset: CameraPreset
  projection: CameraProjection
  orbit: CameraOrbit
  touch: boolean
}

const controls: ChoiceSetting<CameraPreset> = {
  id: 'modeling.mouse-controls', group: 'Modeling', label: 'Mouse controls', defaultValue: 'Zoo',
  options: controlPresets.map((value) => ({ label: value, value })),
}
const projection: ChoiceSetting<CameraProjection> = {
  id: 'modeling.camera-projection', group: 'Modeling', label: 'Camera projection', defaultValue: 'orthographic',
  options: [{ label: 'Orthographic', value: 'orthographic' }, { label: 'Perspective', value: 'perspective' }],
}
const orbit: ChoiceSetting<CameraOrbit> = {
  id: 'modeling.camera-orbit', group: 'Modeling', label: 'Camera orbit', defaultValue: 'spherical',
  options: [{ label: 'Spherical', value: 'spherical' }, { label: 'Trackball', value: 'trackball' }],
}
const touch: ToggleSetting = {
  id: 'modeling.touch-controls', group: 'Modeling', label: 'Touch controls', defaultValue: true,
}

export const cameraDefinitions = [controls, projection, orbit, touch] as const

export function readCameraSettings(settings: Pick<ReturnType<typeof createSettings>, 'read'>): CameraSettings {
  return { preset: settings.read(controls), projection: settings.read(projection), orbit: settings.read(orbit), touch: settings.read(touch) }
}
