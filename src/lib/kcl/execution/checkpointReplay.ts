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
