import { observations as wasmInputs } from '@src/registry/contracts/wasm'
import { cameraCommands } from '@src/lib/cadViewport/registry/cameraCommands'
import { observations as settingsInputs } from '@src/registry/contracts/settings'
import { contribute, factory } from 'plankton'
import { defineEditorArea } from '@src/lib/editors/areas'
import { workspaceAreasFacet } from '@src/lib/editors/registry/contract'
import { kclEditorsExtension } from '@src/lib/kcl/registry'
import { withProjectShellFeature } from '@src/lib/projectSession/next/feature'
import { CamArea } from '@src/lib/cam/CamArea'
import { createCamExecutor } from '@src/lib/cam/executor'
import { camCommands } from '@src/lib/cam/registry/commands'

const camExecutor = factory({
  create: () => {
    const cam = createCamExecutor()
    return {
      exports: cam,
      dispose: () => cam.dispose(),
      start() {
        void cam.load()
      },
    }
  },
})

const camExtension = factory({
  dependencies: {
    kcl: kclEditorsExtension,
    cam: camExecutor,
    camera: cameraCommands,
    commands: camCommands,
    settings: settingsInputs,
    wasm: wasmInputs,
  },
  create: ({ kcl, cam, camera, commands, settings, wasm }) => {
    const area = defineEditorArea(() => ({
      ...kcl,
      cam,
      viewport: {
        settings: settings.settingsService.required(),
        camera,
        commands,
        wasmPromise: wasm.wasmPromiseFacet.value,
      },
    }))({
      id: 'cam.step',
      label: 'CAM',
      icon: 'model',
      priority: -100,
      matches: ({ src }) => /\.(step|stp|kcl)$/i.test(src),
      Component: CamArea,
    })
    return { items: [contribute(workspaceAreasFacet, () => area)] }
  },
})

export default withProjectShellFeature(camExtension, 'cam.areas')
