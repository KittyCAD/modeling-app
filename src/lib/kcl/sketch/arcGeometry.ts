import type { SegmentCtor } from '@rust/kcl-lib/bindings/FrontendApi'
import type { Coords2d } from '@src/lang/util'
import type { SketchHost } from '@src/lib/kcl/sketch/workflow'
import { baseUnitToNumericSuffix } from '@src/lang/wasm'

export function arcCtor(
  input: Pick<SketchHost, 'fileSettings'> & { centerPoint: Coords2d },
  startPoint: Coords2d,
  endPoint: Coords2d,
  clockwise?: boolean
): SegmentCtor {
  const units = baseUnitToNumericSuffix(input.fileSettings.defaultLengthUnit)
  function point([x, y]: Coords2d) {
    return {
      x: { type: 'Var', value: x, units },
      y: { type: 'Var', value: y, units },
    } as const
  }
  return {
    type: 'Arc',
    center: point(input.centerPoint),
    start: point(startPoint),
    end: point(endPoint),
    ...(clockwise === undefined ? {} : { direction: clockwise ? 'cw' : 'ccw' }),
  }
}
