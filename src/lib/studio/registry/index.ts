import { computed, signal } from '@preact/signals-core'
import { exportSave } from '@src/lib/exportSave'
import {
  modelingInteractionViewsFacet,
  modelingViewContextsService,
} from '@src/lib/kcl/registry/contract'
import { StudioControls } from '@src/lib/studio/StudioControls'
import { Studio, type StudioRenderer } from '@src/lib/studio/studio'
import { isErr, trap } from '@src/lib/trap'
import { area } from '@src/lib/workspaces/presets'
import {
  workspaceDefinitionsFacet,
  workspaceTabsService,
} from '@src/lib/workspaces/registry/contract'
import {
  contextualCommandsService,
  MODE_MODELING_COMMAND_SCOPE,
  provideCommand,
} from '@src/registry/contracts/commands'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import { projectSession } from '@src/registry/contracts/projectSession'
import { observeService } from '@src/registry/inputs'
import { contribute, factory } from 'plankton'
import { createElement } from 'react'
import toast from 'react-hot-toast'

const fileName = 'render.png'

export default factory({
  dependencies: {
    commands: observeService(contextualCommandsService),
    models: observeService(modelingViewContextsService),
    tabs: observeService(workspaceTabsService),
    projects: observeService(projectSession),
    files: observeService(fileOperationsService),
  },
  create({ commands, models, projects, files, tabs }) {
    const studio = new Studio()
    const selection = computed(() => tabs.current.value?.selection.value)
    let disposed = false
    const rendering = signal<string>()

    function finishRender() {
      if (rendering.value) toast.dismiss(rendering.value)
      rendering.value = undefined
    }

    async function run(
      action: 'toggle' | 'save',
      currentRenderer: () => StudioRenderer | null | undefined
    ) {
      if (disposed) return
      const renderer = currentRenderer()
      if (!renderer) {
        toast.error(
          'Open a Modeling view with local rendering enabled to render a model.'
        )
        return
      }
      try {
        if (action === 'toggle') {
          const workspace = selection.value
          if (workspace?.workspace.id === 'rendering')
            return await workspace.select('modeling')
          if (workspace?.workspace.id === 'modeling')
            return await workspace.select('rendering')
          const error = studio.toggle(renderer)
          if (error) trap(error)
          return
        }
        if (rendering.value) return
        rendering.value = toast.loading('Rendering high-resolution PNG...')
        const png = await studio
          .capture(renderer, (percent) => {
            if (rendering.value)
              toast.loading(
                percent === 'fallback'
                  ? 'Path tracing unavailable for this model. Saving a raster render...'
                  : `Path tracing... ${percent}%`,
                {
                  id: rendering.value,
                }
              )
          })
          .finally(finishRender)
        const contents = new Uint8Array(await png.arrayBuffer())
        if (disposed || currentRenderer() !== renderer) return
        await exportSave({
          fileOperations: files.required(),
          files: [{ name: fileName, contents }],
          fileName,
          toastId: toast.loading('Saving render...'),
        })
      } catch (error) {
        if (!disposed)
          trap(isErr(error) ? error : new Error('Rendering failed.'))
      }
    }

    function command(action: 'toggle' | 'save') {
      const id = `zds.studio.${action}`
      return provideCommand({
        id,
        name: id,
        groupId: 'engineScene',
        displayName:
          action === 'toggle' ? 'Toggle Rendering Mode' : 'Save Render',
        description:
          action === 'toggle'
            ? 'Switch between Modeling and Rendering to preview the model under soft lights.'
            : 'Save a PNG of this view with the current lighting, background and resolution.',
        icon: 'camera',
        scopes: [MODE_MODELING_COMMAND_SCOPE],
        needsReview: false,
        onSubmit: () => {
          // Keep the originating view when the palette closes during PNG encoding.
          const view = commands.current.value?.commandSource.value?.view
          const currentRenderer = () =>
            view
              ? models.current.value?.value.get(view)?.localRenderer
              : projects.current.value?.project.value?.executingEditor.value
                  ?.sceneInfra.localRenderer
          return run(action, currentRenderer)
        },
      })
    }
    return {
      items: [
        command('toggle'),
        command('save'),
        contribute(workspaceDefinitionsFacet, () => ({
          priority: -1,
          matches: ({ available }) =>
            !!available?.some((item) => item.id === 'kcl.modeling'),
          workspace: {
            id: 'rendering',
            label: 'Rendering',
            defaultScope: 'file' as const,
            defaultVersion: 1,
            layout: {
              kind: 'split' as const,
              direction: 'horizontal' as const,
              id: 'rendering',
              sizes: [75, 25],
              children: [
                area('modeling-scene', 'file', 'kcl.modeling'),
                area('ttc', 'project', 'ttc', true),
              ],
            },
          },
        })),
        contribute(modelingInteractionViewsFacet, () => ({
          id: 'zds.studio.controls',
          matches: (_, interaction) => interaction.id === 'kcl.modeling',
          create: (context) => ({
            Component: () =>
              createElement(StudioControls, {
                context,
                selection,
                studio,
                rendering,
                save: () => run('save', () => context.localRenderer),
              }),
          }),
        })),
      ],
      dispose() {
        disposed = true
        finishRender()
        studio.dispose()
      },
    }
  },
})
