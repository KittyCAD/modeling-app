import type { Configuration } from '@rust/kcl-lib/bindings/Configuration'
import type { ApiPoint2d, Expr } from '@rust/kcl-lib/bindings/FrontendApi'
import type { NumericSuffix } from '@rust/kcl-lib/bindings/NumericSuffix'
import precision from '@rust/kcl-lib/src/frontend/coordinatePrecision.json'
import type { Coords2d } from '@src/lang/util'
import type { DeepPartial } from '@src/lib/types'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { SnapTarget } from '@src/machines/sketchSolve/snapping'

type AppSettings = DeepPartial<Configuration>
type Source = SnapTarget | null | undefined
type PlacedCoordinate = Extract<Expr, { type: 'Var' | 'PlacedVar' }>

export type SketchWriteSettings =
  | AppSettings
  | { configuration: AppSettings; operation: 'drag' | 'gridDrag' }

export function placedPoint(
  [x, y]: Coords2d,
  units: NumericSuffix,
  source: Source,
  ...derivedFrom: Source[]
): ApiPoint2d<PlacedCoordinate> {
  const decimals = Math.max(
    ...[source, ...derivedFrom].map((target) =>
      target?.type === 'grid' ? precision.gridSnap : precision.freehand
    )
  )
  function coordinate(value: number): PlacedCoordinate {
    return precision.gridSnap === precision.freehand
      ? { type: 'Var', value, units }
      : { type: 'PlacedVar', value, units, decimals }
  }
  return { x: coordinate(x), y: coordinate(y) }
}

export function placementCoordinates(
  point: ApiPoint2d<PlacedCoordinate>,
  wasm: ModuleType
): Coords2d {
  function saved(axis: PlacedCoordinate) {
    const decimals =
      axis.type === 'PlacedVar' ? axis.decimals : precision.freehand
    return wasm.round_number_literal(axis.value, decimals)
  }
  return [saved(point.x), saved(point.y)]
}

export function dragSettings(
  configuration: AppSettings,
  gridSnap: boolean
): SketchWriteSettings {
  return { configuration, operation: gridSnap ? 'gridDrag' : 'drag' }
}

export function resolveSketchWriteSettings(settings: SketchWriteSettings) {
  return 'configuration' in settings
    ? settings
    : { configuration: settings, operation: undefined }
}
