// Read-only observations of the active editor and its normal picking state.
export async function attachSelectionObservations(observeStartup) {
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
  if (observeStartup && !window.selectionStartupEvidence) {
    const timeline = []
    window.selectionStartupEvidence = timeline
    let prior
    const probe = setInterval(() => {
      const { scene, renderer } = current()
      const field = scene?.runtime.implicitField?.peek()
      const readiness = {
        connected: Boolean(scene?.isConnected()),
        running: scene?.runtime.executing.peek() ?? null,
        gpu: Boolean(renderer?.gpu),
        fieldSupported: renderer?.implicitFieldSupported ?? null,
        fieldStatus: field?.kind ?? null,
        fieldToken: field?.kind === 'ready' ? field.token : null,
        fieldSubmission: renderer?.implicitFieldSubmission ?? null,
        selectionStage: renderer?.implicitSelectionLoad?.stage ?? null,
        installedGeneration: renderer?.loadedSceneGeneration ?? null,
        picking: scene?.selection.pickingEnabled.peek() ?? false,
        visible: document.visibilityState,
        focused: document.hasFocus(),
      }
      const key = JSON.stringify(readiness)
      if (key !== prior) {
        prior = key
        timeline.push({ at: performance.now(), ...readiness })
      }
      if (readiness.selectionStage === 'installed' || timeline.length >= 80)
        clearInterval(probe)
    }, 50)
  }
  const { scene, renderer } = current()
  if (scene?.presentation !== 'local' || !renderer || !scene.isConnected())
    return false

  let stopWatchingFields
  const fieldPublications = []
  const nextFrame = (renderer) =>
    new Promise((resolve, reject) => {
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
  window.selectionEvidence = {
    source: () => current().view?.executor.editor.state.doc.toString(),
    render: () => current().view?.render(),
    artifactKinds(ids) {
      const graph = current().scene?.runtime.state.peek().artifactGraph
      return ids.map((id) => ({ id, kind: graph?.get(id)?.type ?? null }))
    },
    profilePicker() {
      const { scene, renderer } = current()
      const graph = scene?.runtime.state.peek().artifactGraph
      const regions = []
      renderer?.currentModel?.traverse((object) => {
        if (!object.userData.isSketchRegion) return
        const id = object.userData.faceUuid
        regions.push({
          id,
          vertices: object.geometry.getAttribute('position')?.count,
          targets: renderer.targetsByEntityId.get(id)?.length ?? 0,
          artifact: graph?.get(id)?.type ?? null,
        })
      })
      return {
        regions,
        implicitRegions: [...(renderer?.implicitRegions ?? [])].map(
          ([id, info]) => ({
            id,
            path: info.path,
            point: info.point,
            artifact: graph?.get(info.path)?.type ?? null,
          })
        ),
        filter: renderer?.host.selectionFilter.peek() ?? null,
        internal: scene?.selection.internalPicking.peek() ?? null,
        hoveredRegion: renderer?.hoveredTarget?.userData.isSketchRegion
          ? renderer.hoveredTarget.userData.faceUuid
          : null,
      }
    },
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
        progressiveMesh: renderer.implicitModel?.progressive
          ? {
              token: renderer.implicitModel.token,
              stage: renderer.implicitModel.progressive,
              frames:
                renderer.container.dataset.implicitMeshFrames
                  ?.split(',')
                  .map(Number) ?? [],
            }
          : null,
        rendererReadiness: {
          loadedGeneration: renderer.loadedSceneGeneration ?? null,
          executionVersion: renderer.executionVersion ?? null,
          gpu: Boolean(renderer.gpu),
          facesPickable: renderer.facesPickable,
          fieldSupported: renderer.implicitFieldSupported,
          implicitSelectionLoad: renderer.implicitSelectionLoad ?? null,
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
    async focusSide([x, y, z], distance) {
      const { scene, renderer } = current()
      await scene.sceneInfra.camControls.setCameraToAxis({
        axis: 'y',
        target: { x, y, z },
        distance,
      })
      await nextFrame(renderer)
    },
    async focusFace([x, y, z], [nx, ny, nz], distance) {
      const { scene, renderer } = current()
      await scene.sceneInfra.camControls.lookAt({
        center: { x, y, z },
        vantage: {
          x: x + distance * nx,
          y: y + distance * ny,
          z: z + distance * nz,
        },
        up: { x: 0, y: 0, z: 1 },
      })
      await nextFrame(renderer)
    },
    async sideCamera() {
      const { scene, renderer } = current()
      const controls = scene.sceneInfra.camControls
      await controls.setCameraToAxis({ axis: 'y' })
      await controls.zoomToFit({ padding: 0.18 })
      await nextFrame(renderer)
      await renderer.gpu.device.queue.onSubmittedWorkDone()
    },
    async topCamera() {
      const { scene, renderer } = current()
      const controls = scene.sceneInfra.camControls
      await controls.setCameraToAxis({ axis: 'z' })
      await controls.zoomToFit({ padding: 0.35 })
      await nextFrame(renderer)
    },
    async focusTop([x, y, z], distance) {
      const { scene, renderer } = current()
      await scene.sceneInfra.camControls.setCameraToAxis({
        axis: 'z',
        target: { x, y, z },
        distance,
      })
      await nextFrame(renderer)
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
