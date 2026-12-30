import type { ModelingController } from '@src/lib/kcl/modeling/interaction'
import type { ModelingDocumentAdapter } from '@src/lib/kcl/machine/document'
import { jsAppSettings } from '@src/lib/settings/settingsUtils'
import { reportRejection } from '@src/lib/trap'
import type RustContext from '@src/lib/rustContext'

type NativeSketch = Pick<
  RustContext,
  'restoreSketchCheckpoint' | 'hackSetProgram'
>
type ProgramInput = Parameters<NativeSketch['hackSetProgram']>

/** One replay generation per native context. Replacing the project or sketch invalidates both restore and recovery. */
export function createCheckpointReplay(native: NativeSketch) {
  let generation = 0
  function invalidate() {
    generation++
  }
  async function restore(
    checkpointId: number | null,
    request: {
      current: () => boolean
      source: () => string
      rebuild: (text: string) => Promise<ProgramInput | undefined>
    }
  ) {
    if (!request.current()) return
    const ticket = ++generation
    const current = () => ticket === generation && request.current()
    if (checkpointId !== null) {
      try {
        const result = await native.restoreSketchCheckpoint(checkpointId)
        if (!current()) return
        // Persist the recast text without adding another undo step.
        return {
          sourceDelta: result.kclSource,
          sceneGraphDelta: result.sceneGraphDelta,
          writeToDisk: true,
          addToHistory: false,
          checkpointId,
        }
      } catch (error) {
        if (!current()) return
        console.warn('Failed to restore sketch checkpoint, falling back', error)
      }
    }
    const text = request.source()
    const input = await request.rebuild(text)
    if (!input || !current()) return
    const result = await native.hackSetProgram(...input)
    if (!current()) return
    // A rejected source edit exits the sketch. A stale request produces no event.
    if (result.type !== 'Success')
      return checkpointId === null ? ('exit' as const) : undefined
    return {
      sourceDelta: { text },
      sceneGraphDelta: {
        new_graph: result.sceneGraph,
        new_objects: [],
        invalidates_ids: true,
        exec_outcome: result.execOutcome,
      },
      writeToDisk: false,
      addToHistory: false,
      updateEditor: checkpointId === null ? false : undefined,
      checkpointId:
        checkpointId === null ? (result.checkpointId ?? null) : null,
    }
  }
  return { restore, invalidate }
}

/** Serialize history restores for this document while its sketch still owns the native model. */
export function bindSketchReplay(
  document: ModelingDocumentAdapter,
  getController: () => ModelingController | undefined,
  rustContext: RustContext,
  programFor: (code: string) => ProgramInput[0] | null,
  sketchExecuted: (successful: boolean) => void
) {
  let pending = Promise.resolve()
  const transactions = document.bind((code, id, live) => {
    const controller = getController()
    const sketch = controller?.sketch.peek()
    if (!controller || !sketch || !controller.sketching.peek()) return
    const current = () =>
      getController() === controller &&
      live() &&
      controller.sketch.peek() === sketch
    pending = pending
      .then(async () => {
        if (!current()) return
        const data = await rustContext.checkpointReplay.restore(id, {
          current,
          source: () => code,
          rebuild: async () => {
            const program = programFor(code)
            if (program)
              return [program, jsAppSettings(rustContext.settingsActor)]
          },
        })
        if (!current() || data === undefined) return
        if (id === null) sketchExecuted(data !== 'exit')
        if (data === 'exit') {
          void controller.exitSketch()
          return
        }
        document.checkpointId = data.checkpointId
        controller.sketch.peek()?.send({ type: 'update sketch outcome', data })
      })
      .catch(reportRejection)
  })

  return { transactions, flush: () => pending }
}
