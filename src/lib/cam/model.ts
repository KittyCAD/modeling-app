import type { StepMesh } from 'occt-import-js'
import type { SettingsRegistryService } from '@src/registry/contracts/settings'
import { openImportedScene } from '@src/lib/cadViewport/importedScene'
import { addPreview, type PreviewOptions } from '@src/lib/cam/overlay'
import type { PlanarFace, Toolpath } from '@src/lib/cam/facing'
import { stepGeometry } from '@src/lib/cam/stepGeometry'

export function mountModel(
  canvas: HTMLCanvasElement,
  meshes: StepMesh[],
  settings: SettingsRegistryService
) {
  const geometry = stepGeometry(meshes)
  const scene = openImportedScene(canvas, geometry.build, settings)
  let preview: ReturnType<typeof addPreview> | undefined
  let closed = false
  return {
    ...scene,
    resolveFace: geometry.resolve,
    focus: () => canvas.focus({ preventScroll: true }),
    show(face?: PlanarFace, path?: Toolpath) {
      if (closed) return
      preview?.dispose()
      preview = face ? addPreview(scene.overlay, face, path) : undefined
      scene.redraw()
    },
    seek(time: number, options: PreviewOptions) {
      if (closed) return
      preview?.seek(time, options)
      scene.redraw()
    },
    dispose() {
      closed = true
      preview?.dispose()
      scene.dispose()
    },
  }
}
