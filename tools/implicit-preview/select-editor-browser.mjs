// Read-only observations of the active editor and its normal picking state.
export async function attachSelectionObservations() {
  if (!window.app) return false
  const { modelingViewContextsService } = await import(
    '/src/lib/kcl/registry/contract.ts'
  )
  const views = window.app.registry.optional(modelingViewContextsService)
  const current = () => {
    const view = [...(views?.peek()?.values() ?? [])].find((candidate) =>
      candidate.executor.editor.src.peek()?.endsWith('/main.kcl')
    )
    const scene = view?.session.resource.peek()
    return { view, scene, renderer: scene?.sceneInfra.localRenderer }
  }
  const { scene, renderer } = current()
  if (scene?.presentation !== 'local' || !renderer || !scene.isConnected())
    return false

  let stopWatchingFields
  const fieldPublications = []
  window.selectionEvidence = {
    source: () => current().view?.executor.editor.state.doc.toString(),
    state: () => {
      const { view, scene, renderer } = current()
      if (!scene || !renderer) return null
      const runtime = scene.runtime
      const field = runtime.implicitField?.peek()
      const execution = runtime.state.peek()
      const references = scene.selection.displayed.peek().map((selection) => {
        const reference = selection.reference
        const face =
          reference.type === 'face'
            ? execution.artifactGraph.get(reference.face_id)
            : undefined
        return {
          reference,
          artifact: face
            ? {
                id: face.id,
                type: face.type,
                subType: face.subType,
                sweepId: face.sweepId,
              }
            : null,
        }
      })
      return {
        revision: runtime.executionRevision.peek(),
        generation: execution.engineSceneGeneration,
        running: view.viewExecution.state.peek().running,
        executing: runtime.executing.peek(),
        failure: runtime.failed.peek(),
        dialogOpen: scene.selection.dialogOpen.peek(),
        selectionError: scene.selection.error.peek()?.message ?? null,
        implicitStatus: field?.kind ?? null,
        implicitToken: field?.kind === 'ready' ? field.token : null,
        fieldSubmission: renderer.implicitFieldSubmission ?? null,
        selectionToken: renderer.implicitSelectionToken ?? null,
        selectionTiming: renderer.implicitSelectionTiming ?? null,
        rendererReadiness: {
          loadedGeneration: renderer.loadedSceneGeneration ?? null,
          executionVersion: renderer.executionVersion ?? null,
          gpu: Boolean(renderer.gpu),
          facesPickable: renderer.facesPickable,
          fieldSupported: renderer.implicitFieldSupported,
        },
        pickingEnabled: scene.selection.pickingEnabled.peek(),
        currentLocalPicker: Boolean(
          renderer.currentModel &&
            renderer.isLoadedSceneCurrent() &&
            !renderer.pickingSuspendedForPreview
        ),
        references,
        activeInteraction: view.interactions.active.peek()?.id ?? null,
      }
    },
    watchImplicitFields() {
      stopWatchingFields?.()
      fieldPublications.length = 0
      const fields = current().scene?.runtime.implicitField
      if (!fields) throw new Error('No live implicit field signal to observe')
      stopWatchingFields = fields.subscribe((field) => {
        fieldPublications.push({
          at: performance.timeOrigin + performance.now(),
          state: field?.kind ?? null,
          token: field?.kind === 'ready' ? field.token : null,
        })
      })
    },
    stopWatchingImplicitFields() {
      stopWatchingFields?.()
      stopWatchingFields = undefined
      return fieldPublications.slice()
    },
    async topCamera() {
      const { scene, renderer } = current()
      const controls = scene.sceneInfra.camControls
      await controls.setCameraToAxis({ axis: 'z' })
      await controls.zoomToFit({ padding: 0.35 })
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          stop()
          reject(new Error('No renderer frame after camera change'))
        }, 5000)
        const stop = renderer.subscribeFrames(() => {
          clearTimeout(timer)
          stop()
          resolve()
        })
        renderer.invalidateBaseRender()
      })
    },
    project([x, y, z]) {
      const { renderer } = current()
      const { camera } = renderer
      const rect = renderer.gpu.renderer.domElement.getBoundingClientRect()
      const point = new camera.position.constructor(
        x / 1000,
        z / 1000,
        -y / 1000
      ).project(camera)
      const clientX = rect.left + ((point.x + 1) * rect.width) / 2
      const clientY = rect.top + ((1 - point.y) * rect.height) / 2
      if (
        !Number.isFinite(clientX + clientY) ||
        clientX < rect.left ||
        clientX > rect.right ||
        clientY < rect.top ||
        clientY > rect.bottom
      )
        throw new Error('The world witness projects outside the viewport.')
      return { x: clientX, y: clientY }
    },
  }
  return true
}
