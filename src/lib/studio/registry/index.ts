import { exportSave } from '@src/lib/exportSave'
import { modelingViewContextsService } from '@src/lib/kcl/registry/contract'
import { Studio } from '@src/lib/studio/studio'
import { isErr, trap } from '@src/lib/trap'
import {
  contextualCommandsService,
  MODE_MODELING_COMMAND_SCOPE,
  provideCommand,
} from '@src/registry/contracts/commands'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import { projectSession } from '@src/registry/contracts/projectSession'
import { observeService } from '@src/registry/inputs'
import { factory } from 'plankton'
import toast from 'react-hot-toast'

const fileName = 'studio-render.png'

export default factory({
  dependencies: {
    commands: observeService(contextualCommandsService),
    models: observeService(modelingViewContextsService),
    projects: observeService(projectSession),
    files: observeService(fileOperationsService),
  },
  create({ commands, models, projects, files }) {
    const studio = new Studio()
    let disposed = false
    let rendering: string | undefined

    function finishRender() {
      if (rendering) toast.dismiss(rendering)
      rendering = undefined
    }

    function command(action: 'toggle' | 'save') {
      const id = `zds.studio.${action}`
      return provideCommand({
        id,
        name: id,
        groupId: 'engineScene',
        displayName:
          action === 'toggle' ? 'Toggle Studio Mode' : 'Save Studio Render',
        description:
          action === 'toggle'
            ? 'Preview the model with studio lighting in the local renderer.'
            : 'Save a 5K PNG of this view with the Directional path-tracing preset on supported models and GPUs.',
        icon: 'camera',
        scopes: [MODE_MODELING_COMMAND_SCOPE],
        needsReview: false,
        onSubmit: async () => {
          if (disposed) return
          // Keep the originating view when the palette closes during PNG encoding.
          const view = commands.current.value?.commandSource.value?.view
          const currentRenderer = () =>
            view
              ? models.current.value?.value.get(view)?.localRenderer
              : projects.current.value?.project.value?.executingEditor.value
                  ?.sceneInfra.localRenderer
          const renderer = currentRenderer()
          if (!renderer) {
            toast.error(
              'Studio requires an open Modeling view with local rendering enabled.'
            )
            return
          }
          try {
            if (action === 'toggle') {
              const error = studio.toggle(renderer)
              if (error) trap(error)
              return
            }
            if (rendering) return
            rendering = toast.loading('Rendering high-resolution Studio PNG...')
            const png = await studio
              .capture(renderer, (percent) => {
                if (rendering)
                  toast.loading(`Path tracing Studio render... ${percent}%`, {
                    id: rendering,
                  })
              })
              .finally(finishRender)
            const contents = new Uint8Array(await png.arrayBuffer())
            if (disposed || currentRenderer() !== renderer) return
            await exportSave({
              fileOperations: files.required(),
              files: [{ name: fileName, contents }],
              fileName,
              toastId: toast.loading('Saving Studio render...'),
            })
          } catch (error) {
            if (!disposed)
              trap(isErr(error) ? error : new Error('Studio rendering failed.'))
          }
        },
      })
    }
    return {
      items: [command('toggle'), command('save')],
      dispose() {
        disposed = true
        finishRender()
        studio.dispose()
      },
    }
  },
})
