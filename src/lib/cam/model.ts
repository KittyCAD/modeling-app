import type { StepMesh } from 'occt-import-js'
import type { SettingsRegistryService } from '@src/registry/contracts/settings'
import { openImportedScene } from '@src/lib/cadViewport/importedScene'
import { addPreview } from '@src/lib/cam/overlay'
import type { PlanarFace, Toolpath } from '@src/lib/cam/facing'
import { stepGeometry } from '@src/lib/cam/stepGeometry'

export function mountModel(
  canvas: HTMLCanvasElement,
  meshes: StepMesh[],
  settings: SettingsRegistryService,
  onPick: (face: PlanarFace | Error | undefined) => void
) {
  const geometry = stepGeometry(meshes)
  const scene = openImportedScene(canvas, geometry.build, settings, (id) =>
    onPick(id === undefined ? undefined : geometry.resolve(Number(id)))
  )
  let preview: ReturnType<typeof addPreview> | undefined
  let closed = false
  return {
    ...scene,
    show(face?: PlanarFace, path?: Toolpath) {
      if (closed) return
      preview?.dispose()
      preview = face ? addPreview(scene.overlay, face, path) : undefined
      scene.redraw()
    },
    seek(time: number) {
      if (closed) return
      preview?.seek(time)
      scene.redraw()
    },
    dispose() {
      closed = true
      preview?.dispose()
      scene.dispose()
    },
  }
}
