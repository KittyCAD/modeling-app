import type { Configuration } from '@rust/kcl-lib/bindings/Configuration'
import precision from '@rust/kcl-lib/src/frontend/coordinatePrecision.json'
import type { DeepPartial } from '@src/lib/types'
import type { SnapTarget } from '@src/machines/sketchSolve/snapping'

type AppSettings = DeepPartial<Configuration>
type PlacementDecimals = { start: number; center: number; end?: number }

export type SketchWriteSettings =
  | AppSettings
  | { configuration: AppSettings; decimals: number | PlacementDecimals }

function settingsWithDecimals(
  configuration: AppSettings,
  decimals: number
): SketchWriteSettings {
  return decimals === precision.freehand
    ? configuration
    : { configuration, decimals }
}

export function placementDecimals(target?: SnapTarget) {
  return target?.type === 'grid' ? precision.gridSnap : precision.freehand
}

export function pointPlacementSettings(
  configuration: AppSettings,
  decimals: PlacementDecimals
): SketchWriteSettings {
  if (
    decimals.start === decimals.center &&
    (decimals.end === undefined || decimals.end === decimals.start)
  ) {
    return settingsWithDecimals(configuration, decimals.start)
  }
  return { configuration, decimals }
}

export function placementSettings(
  configuration: AppSettings,
  ...targets: (SnapTarget | null | undefined)[]
): SketchWriteSettings {
  return settingsWithDecimals(
    configuration,
    targets.some((target) => target?.type === 'grid')
      ? precision.gridSnap
      : precision.freehand
  )
}

export function dragSettings(
  configuration: AppSettings,
  gridSnap: boolean
): SketchWriteSettings {
  return settingsWithDecimals(
    configuration,
    gridSnap ? precision.gridSnap : precision.drag
  )
}

export function resolveSketchWriteSettings(settings: SketchWriteSettings) {
  return 'configuration' in settings
    ? settings
    : { configuration: settings, decimals: precision.freehand }
}
