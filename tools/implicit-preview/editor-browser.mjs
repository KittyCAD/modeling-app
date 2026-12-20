// Functions passed to Playwright run in the real ZDS page. No app source
// changes or transport replacements are required.
export async function attachEditorBenchmark() {
  const { modelingViewContextsService } = await import(
    '/src/lib/kcl/registry/contract.ts'
  )
  const views = window.app.registry
    .optional(modelingViewContextsService)
    ?.peek()
  const view = [...(views?.values() || [])].find((candidate) =>
    candidate.executor.editor.src.peek()?.endsWith('/main.kcl')
  )
  const scene = view?.session.resource.peek()
  const renderer = scene?.sceneInfra?.localRenderer
  if (
    !view ||
    !scene ||
    !renderer ||
    !scene.isConnected() ||
    scene.presentation !== 'local'
  ) {
    return false
  }
  const { runtime } = scene
  const editor = view.executor.editor
  let measurement
  const state = () => ({
    scene: scene.presentation,
    generation: runtime.state.peek().engineSceneGeneration,
    revision: runtime.executionRevision.peek(),
    running: view.viewExecution.state.peek().running,
    executing: runtime.executing.peek(),
    failed: runtime.failed.peek(),
    connected: scene.isConnected(),
    settled: renderer.isModelSettled,
    loadFailed: renderer.nativeFinalExportFailed,
    preview: Boolean(renderer.executionPreviewModel),
    implicitToken:
      runtime.implicitField?.peek()?.kind === 'ready'
        ? runtime.implicitField.peek().token
        : null,
    implicitSubmission: renderer.implicitFieldSubmission ?? null,
    finalModelInstalled: Boolean(
      renderer.currentModel &&
        renderer.nativeFinalModelVersion === renderer.executionVersion
    ),
    selectable: Boolean(
      renderer.currentModel &&
        renderer.isLoadedSceneCurrent() &&
        !renderer.pickingSuspendedForPreview &&
        scene.selection.pickingEnabled.peek()
    ),
    loadedGeneration: renderer.loadedSceneGeneration,
    file: editor.src.peek(),
    rendererVersion: renderer.executionVersion,
  })
  const now = () => performance.now()
  const note = (kind) => {
    if (measurement) {
      measurement.events.push({
        kind,
        ms: now() - measurement.start,
        ...state(),
      })
    }
  }
  view.viewExecution.state.subscribe((next) =>
    note(next.running ? 'requested-or-queued' : 'view-settled')
  )
  runtime.executing.subscribe((running) =>
    note(running ? 'execution-start' : 'execution-end')
  )
  editor.subscribe((change) => {
    if (change.docChanged) {
      note('document-change')
    }
  })
  renderer.subscribeFrames(() => {
    if (!measurement) {
      return
    }
    const s = state()
    const kind =
      s.implicitToken && s.implicitSubmission?.token === s.implicitToken
        ? 'implicit-field'
        : s.preview
          ? 'preview'
          : s.finalModelInstalled
            ? 'final-glb'
            : 'other'
    const mark = `editor-frame-${measurement.key}-${measurement.frames.length}`
    performance.mark(mark)
    measurement.frames.push({ kind, mark, ms: now() - measurement.start, ...s })
  })
  window.editorBenchmark = {
    state,
    async begin(key, text, unchanged) {
      if (measurement) {
        throw Error('Previous editor measurement still active')
      }
      measurement = {
        key,
        start: now(),
        before: state(),
        events: [],
        frames: [],
      }
      measurement.selectableTimer = setInterval(() => {
        const current = state()
        if (
          current.generation !== measurement.before.generation &&
          current.selectable
        ) {
          measurement.selectableObservedMs = now() - measurement.start
          clearInterval(measurement.selectableTimer)
        }
      }, 25)
      performance.mark(`editor-edit-${key}`)
      if (unchanged) {
        await view.render()
      } else {
        const old = editor.contents.peek()
        if (old === text) {
          throw Error('Edit must change the active document')
        }
        let from = 0
        let tail = 0
        while (
          from < old.length &&
          from < text.length &&
          old[from] === text[from]
        ) {
          from++
        }
        while (
          tail < old.length - from &&
          tail < text.length - from &&
          old[old.length - tail - 1] === text[text.length - tail - 1]
        ) {
          tail++
        }
        editor.dispatch({
          changes: {
            from,
            to: old.length - tail,
            insert: text.slice(from, text.length - tail),
          },
          userEvent: 'input',
        })
        if (editor.contents.peek() !== text) {
          throw Error('Editor did not accept the requested source')
        }
      }
      return performance.timeOrigin + measurement.start
    },
    observeSettlement() {
      measurement.after = state()
      measurement.settlementObservedMs = now() - measurement.start
    },
    end() {
      const result = measurement
      clearInterval(result.selectableTimer)
      delete result.selectableTimer
      measurement = undefined
      return result
    },
    editorMatches: (text) => editor.contents.peek() === text,
    async frameCamera() {
      const controls = scene.sceneInfra.camControls
      await controls.setCameraToAxis({
        axis: 'z',
        target: { x: 0, y: 0, z: 6 },
        distance: 200,
      })
    },
    atlas() {
      const camera = renderer.camera
      const box = renderer.gpu.renderer.domElement.getBoundingClientRect()
      const project = (x, y, z = 12) => {
        const v = new camera.position.constructor(
          x / 1000,
          z / 1000,
          -y / 1000
        ).project(camera)
        return [
          (box.left + ((v.x + 1) * box.width) / 2) / innerWidth,
          (box.top + ((1 - v.y) * box.height) / 2) / innerHeight,
        ]
      }
      return {
        outside: project(42, 0),
        material: project(0, 0),
        matrix: [
          ...camera.matrixWorldInverse.elements,
          ...camera.projectionMatrix.elements,
        ],
        holes: Array.from({ length: 100 }, (_, i) => {
          const x = -36 + 8 * (i % 10)
          const y = -22.5 + 5 * Math.floor(i / 10)
          return {
            center: project(x, y),
            radius: [
              [1.2, 0],
              [-1.2, 0],
              [0, 1.2],
              [0, -1.2],
            ].map(([dx, dy]) => project(x + dx, y + dy)),
          }
        }),
      }
    },
    async exportBoundary() {
      const files = await runtime.exportModel({
        type: 'rhino',
        coords: {
          forward: { axis: 'y', direction: 'negative' },
          up: { axis: 'z', direction: 'positive' },
        },
        units: 'mm',
      })
      return files.map((file) => ({
        name: file.name,
        bytes: new Uint8Array(file.contents).toBase64(),
      }))
    },
  }
  return true
}
