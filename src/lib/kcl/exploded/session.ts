import { signal } from '@preact/signals-core'
import type { PartPreviewStatus } from '@src/lib/kcl/assemblyMap/partPreview'
import {
  assemblyTitle,
  type VerticalResult,
} from '@src/lib/kcl/assemblyMap/vertical'
import type {
  createAssemblyViewport,
  Navigation,
} from '@src/lib/kcl/exploded/viewport'
import { createScenePresentationPreferences } from '@src/lib/kcl/scene/presentationPreferences'
import { isErr } from '@src/lib/trap'

type Viewport = Awaited<ReturnType<typeof createAssemblyViewport>>

/** One area owns its camera and explosion history. Pause the canvas while Tree is visible. */
export function createAssemblySession(data: VerticalResult) {
  const hover = signal<string | undefined>()
  const navigation = signal<Navigation>({
    trail: [],
    back: false,
    parts: [],
    canExpand: false,
  })
  const status = signal<PartPreviewStatus>('connecting')
  const canvas = document.createElement('div')
  let controller: AbortController | undefined
  let view: Viewport | undefined
  let preferences:
    | ReturnType<typeof createScenePresentationPreferences>
    | undefined

  function detach() {
    controller?.abort()
    controller = undefined
    view?.setActive(false)
    canvas.remove()
  }

  async function attach(host: HTMLDivElement, retry = false) {
    host.append(canvas)
    if (view) {
      view.setActive(true)
      return
    }
    const execution = new AbortController()
    controller = execution
    const { signal } = execution
    status.value = 'connecting'
    try {
      const [model, { createAssemblyViewport }] = await Promise.all([
        data.loadModel(
          data.graph.root,
          signal,
          { width: host.clientWidth, height: host.clientHeight },
          (progress) => {
            if (controller === execution && !signal.aborted)
              status.value = progress
          },
          retry
        ),
        import('@src/lib/kcl/exploded/viewport'),
      ])
      signal.throwIfAborted()
      if (isErr(model)) {
        status.value = model
        return
      }
      const settings = data.getSettings()
      const appearance = createScenePresentationPreferences(
        () => settings.current.value
      )
      let opened: Viewport | undefined
      try {
        opened = await createAssemblyViewport(
          canvas,
          data.graph,
          (node) => {
            hover.value = node && assemblyTitle(data, node.path)
          },
          (state) => {
            navigation.value = state
          },
          appearance.localRenderer,
          signal,
          (path) => assemblyTitle(data, path)
        )
        signal.throwIfAborted()
        const hasGeometry = await opened.display(
          model.glb,
          model.members,
          signal
        )
        signal.throwIfAborted()
        if (!hasGeometry) {
          status.value = new Error('No solid geometry to display.')
          return
        }
        opened.setActive(true)
        view = opened
        preferences = appearance
        status.value = 'ready'
      } finally {
        if (preferences !== appearance) {
          opened?.dispose()
          appearance.dispose()
        }
      }
    } catch (cause) {
      if (!signal.aborted) {
        execution.abort()
        status.value = isErr(cause)
          ? cause
          : new Error('Could not open the assembly.')
      }
    } finally {
      if (controller === execution) controller = undefined
    }
  }

  return {
    canvas,
    hover,
    navigation,
    status,
    get view() {
      return view
    },
    attach,
    detach,
    dispose() {
      detach()
      view?.dispose()
      view = undefined
      preferences?.dispose()
      preferences = undefined
    },
  }
}

export type AssemblySession = ReturnType<typeof createAssemblySession>
