import type { ControllerTarget } from '@src/lib/kcl/modeling/interaction'

export function selectSketchPlane(
  planeOrFaceId: string | undefined,
  kclManager?: ControllerTarget
) {
  if (!kclManager || !planeOrFaceId) return

  kclManager.controller?.input({
    type: 'Select sketch solve plane',
    data: planeOrFaceId,
  })
}
