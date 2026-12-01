import { MapMode, type ChangeDesc } from '@codemirror/state'
import { waitFor, type ActorRefFrom, type SnapshotFrom } from 'xstate'
import type { Signal } from '@preact/signals-core'
import type { KclManager } from '@src/lang/KclManager'
import { parse, resultIsOk } from '@src/lang/wasm'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { Editor } from '@src/lib/editors/registry/contract'
import type { BorrowedModelRefresh } from '@src/lib/kcl/execution/runtime'
import type { MachineSceneResource } from '@src/lib/kcl/scene/open'
import type { createModelingDocumentAdapter } from '@src/lib/kcl/machine/document'
import type { modelingMachine } from '@src/machines/modelingMachine'
import type { sketchSolveMachine } from '@src/machines/sketchSolve/sketchSolveDiagram'
import type { SketchSolveSelectionId } from '@src/machines/sketchSolve/sketchSolveSelection'
import { getSourceRangesForObjectId } from '@src/machines/sketchSolve/sketchSolveImpl'
import { getCurrentSketchObjectsById } from '@src/machines/sketchSolve/sceneGraphUtils'
import { isErr, reportRejection } from '@src/lib/trap'

/** Refresh the existing sketch actor against external source and settings.
 * The equipped tool is restored after its unfinished gesture drains. Publication
 * stays blocked while the document is newer than the native result, including
 * incomplete source that cannot execute yet.
 */
export function createMachineSketchRefresh({
  editor,
  model,
  actor,
  document,
  scene,
  wasm,
  invalidate,
  isClosed,
  refreshing,
}: {
  editor: Editor
  model: KclManager
  actor: ActorRefFrom<typeof modelingMachine>
  document: ReturnType<typeof createModelingDocumentAdapter>
  scene: MachineSceneResource
  wasm: ModuleType
  invalidate: () => Promise<void>
  isClosed: () => boolean
  refreshing: Signal<boolean>
}) {
  // Keep the sketch actor, but cancel its unfinished gesture before replacing
  // native geometry. Old tool cleanup must not publish over external edits.
  const prepareRefresh = (): typeof pendingRefresh => {
    if (pendingRefresh) return pendingRefresh
    const sketch = actor.getSnapshot().children.sketchSolveMachine as
      | ActorRefFrom<typeof sketchSolveMachine>
      | undefined
    if (!sketch || !actor.getSnapshot().matches('sketchSolveMode')) return
    const sketchContextBeforeRefresh = sketch.getSnapshot().context
    refreshing.value = true
    document.setPublishingEnabled(false)
    // This promise includes tool/drag cleanup and draining the native queue.
    // Replacement geometry must wait for both before restoring the saved tool.
    const gestureCleanupComplete = (async () => {
      if (sketchContextBeforeRefresh.sketchSolveToolName) {
        sketch.send({ type: 'unequip tool' })
        await waitFor(
          sketch,
          (snapshot) =>
            snapshot.status !== 'active' || snapshot.matches('move and select')
        )
      }
      if (
        scene.sceneInfra.selected?.hasBeenDragged &&
        !sketchContextBeforeRefresh.sketchSolveToolName
      ) {
        await scene.sceneInfra.onDragEndCallback({
          mouseEvent: new MouseEvent('mouseup'),
          selected: scene.sceneInfra.selected.object,
          intersects: [],
        })
      }
      scene.sceneInfra.selected = null
      scene.sceneInfra.areaSelect = null
      await scene.runtime.nativeContextHost.run(async () => {})
    })()
    pendingRefresh = {
      sketch,
      sketchContextBeforeRefresh,
      gestureCleanupComplete,
    }
    return pendingRefresh
  }
  let pendingRefresh:
    | {
        sketch: ActorRefFrom<typeof sketchSolveMachine>
        sketchContextBeforeRefresh: SnapshotFrom<
          typeof sketchSolveMachine
        >['context']
        gestureCleanupComplete: Promise<void>
        changes?: ChangeDesc
      }
    | undefined
  const onDocumentChanged = (changes: ChangeDesc) => {
    const refresh = prepareRefresh()
    if (refresh) {
      refresh.changes = refresh.changes
        ? refresh.changes.composeDesc(changes)
        : changes
      void refresh.gestureCleanupComplete.catch(reportRejection)
    } else void invalidate().catch(reportRejection)
  }
  const blockStaleInput = (event: Event) => {
    const cameraGesture =
      event instanceof MouseEvent &&
      (event.button > 0 || (event.buttons & ~1) !== 0)
    if (refreshing.peek() && !cameraGesture) event.stopImmediatePropagation()
  }
  const viewport = scene.element
  const blockedEvents = [
    'mousedown',
    'mouseup',
    'mousemove',
    'pointerdown',
    'pointerup',
    'pointermove',
    'click',
    'dblclick',
  ]
  for (const name of blockedEvents)
    viewport.addEventListener(name, blockStaleInput, true)

  let refreshQueue: Promise<unknown> = Promise.resolve()
  const execute: BorrowedModelRefresh = (snapshot, settings, run) => {
    const refresh = async () => {
      const pending = prepareRefresh()
      if (!pending || isClosed()) {
        await invalidate()
        return run()
      }
      await pending.gestureCleanupComplete
      const code = new TextDecoder().decode(snapshot.files.get(snapshot.src))
      const isCurrent = () => !isClosed() && editor.contents.peek() === code
      let succeeded = false
      try {
        const result = await run()
        succeeded = true
        return result
      } finally {
        if (isCurrent()) {
          const parsed = parse(code, wasm)
          if (!isErr(parsed) && resultIsOk(parsed)) {
            if (succeeded) {
              model.fileSettings = scene.runtime.fileSettings.peek()
              scene.sceneInfra.baseUnit =
                model.fileSettings.defaultLengthUnit ??
                scene.preferences.defaultUnit.peek()
              model.adoptExecution(
                code,
                parsed.program,
                scene.runtime.state.peek()
              )
            } else model.ast = parsed.program
            const refreshed = await model.refreshSketchAfterExecution(
              code,
              settings,
              isCurrent
            )
            if (
              isCurrent() &&
              (refreshed || pending.sketch.getSnapshot().status !== 'active')
            ) {
              const current = pending.sketch.getSnapshot()
              if (
                current.status === 'active' &&
                actor.getSnapshot().matches('sketchSolveMode')
              ) {
                const selectedIds = retainedSketchSelections(
                  pending.sketchContextBeforeRefresh,
                  current.context,
                  code,
                  pending.changes
                )
                if (pending.sketchContextBeforeRefresh.sketchSolveToolName)
                  pending.sketch.send({
                    type: 'equip tool',
                    data: {
                      tool: pending.sketchContextBeforeRefresh
                        .sketchSolveToolName,
                    },
                    forceEquip: true,
                  })
                pending.sketch.send({
                  type: 'update selected ids',
                  data: { selectedIds, replaceExistingSelection: true },
                })
              }
              pendingRefresh = undefined
              refreshing.value = false
              document.setPublishingEnabled(true)
            }
          }
        }
      }
    }
    const result = refreshQueue.then(refresh)
    refreshQueue = result.catch(() => {})
    return result
  }
  return {
    onDocumentChanged,
    execute,
    dispose: () => {
      for (const name of blockedEvents)
        viewport.removeEventListener(name, blockStaleInput, true)
    },
  }
}

/** Keep selections whose defining source survived, remapping an ID only when
 * the current sketch contains a unique match. Numeric IDs alone are insufficient
 * because native execution may reuse them for different geometry after deletion.
 */
function retainedSketchSelections(
  previous: SnapshotFrom<typeof sketchSolveMachine>['context'],
  current: SnapshotFrom<typeof sketchSolveMachine>['context'],
  code: string,
  changes: ChangeDesc | undefined
): SketchSolveSelectionId[] {
  const objects = getCurrentSketchObjectsById(
    current.sketchExecOutcome?.sceneGraphDelta.new_graph.objects ?? [],
    current.sketchId
  )
  const oldObjects =
    previous.sketchExecOutcome?.sceneGraphDelta.new_graph.objects ?? []
  // Frontend IDs can be reused after deletion. Retain a pick only
  // when its kind, label, and defining source still identify it.
  const previousCode = previous.sketchExecOutcome?.sourceDelta.text ?? ''
  return previous.selectedIds.flatMap<SketchSolveSelectionId>((id) => {
    if (typeof id !== 'number') return [id]
    const before = oldObjects[id]
    if (!before) return []
    const beforeRanges = getSourceRangesForObjectId(oldObjects, id)
    const candidates = objects.filter((next) => {
      if (next.kind.type !== before.kind.type || next.label !== before.label)
        return false
      if (
        before.kind.type === 'Segment' &&
        (next.kind.type !== 'Segment' ||
          next.kind.segment.type !== before.kind.segment.type)
      )
        return false
      const afterRanges = getSourceRangesForObjectId(objects, next.id)
      return (
        beforeRanges.length > 0 &&
        beforeRanges.length === afterRanges.length &&
        beforeRanges.every((range, index) => {
          const after = afterRanges[index]
          return (
            range[2] === after[2] &&
            (previousCode.slice(range[0], range[1]) ===
              code.slice(after[0], after[1]) ||
              (changes !== undefined &&
                changes.mapPos(range[0], 1, MapMode.TrackDel) === after[0] &&
                changes.mapPos(range[1], -1, MapMode.TrackDel) === after[1] &&
                after[0] < after[1]))
          )
        })
      )
    })
    // Prefer an unchanged ID within matching source; otherwise remap a uniquely identified
    // entity. Ambiguous matches are cleared rather than guessed.
    const retained = candidates.find((next) => next.id === id)
    return retained
      ? [retained.id]
      : candidates.length === 1
        ? [candidates[0].id]
        : []
  })
}
