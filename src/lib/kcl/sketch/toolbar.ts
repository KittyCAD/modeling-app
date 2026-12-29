import { effect, type ReadonlySignal } from '@preact/signals-core'
import { getSketchVariableNameFromNodePath } from '@src/lang/queryAst'
import { ROOT_MODULE_ID } from '@src/lang/wasm'
import type { ModelingSession } from '@src/lib/kcl/modeling/sessionController'
import type { ModelingResults } from '@src/lib/kcl/execution/results'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type {
  buildToolbarConfig,
  ToolbarItemCallbackProps,
} from '@src/lib/toolbar'
import { TOOLBAR_COMMAND_IDS } from '@src/registry/extensions/commands/toolbarCommands'

/** A requested tool must be available on this view's toolbar. The sketch may
 * change while we enter it or wait for the last tool to release its draft. */
export function bindSketchToolbar({
  toolbarConfig,
  actor,
  results,
  wasm,
  lifetime,
  readOnly,
  dialogOpen,
  actions,
  readSketch,
  modelingDisabledReason,
  sketchDisabledReason,
}: {
  toolbarConfig: Pick<ReturnType<typeof buildToolbarConfig>, 'sketchSolve'>
  actor: Pick<
    ModelingSession,
    'send' | 'until' | 'sketching' | 'sketch' | 'pickingPlane' | 'activeTool'
  >
  results: Pick<ModelingResults, 'ast' | 'artifactGraph'>
  wasm: ModuleType
  lifetime: AbortSignal
  readOnly: ReadonlySignal<boolean>
  dialogOpen: ReadonlySignal<boolean>
  actions: ToolbarItemCallbackProps['actions']
  readSketch: () => ToolbarItemCallbackProps['sketch']
  modelingDisabledReason: () => string | undefined
  sketchDisabledReason: () => string | undefined
}) {
  const sketchItems = toolbarConfig.sketchSolve.items.flatMap((item) =>
    item === 'break' ? [] : 'array' in item ? item.array : [item]
  )
  const sketchButtons = new Map(
    Object.entries(TOOLBAR_COMMAND_IDS.sketchSolve).map(
      ([key, command]) =>
        [key, sketchItems.find((item) => item.command === command)] as const
    )
  )
  function findSketch(name: string) {
    const sketches = [...results.artifactGraph.values()]
      .filter((item) => item.type === 'sketchBlock')
      .filter(
        (item) =>
          item.codeRef.range[2] === ROOT_MODULE_ID &&
          (!name ||
            getSketchVariableNameFromNodePath(
              item.codeRef.pathToNode,
              results.ast,
              wasm
            ) === name)
      )
    const [sketch] = sketches
    if (!sketch) return new Error('No matching sketch in the active file.')
    if (sketches.length !== 1)
      return new Error('Specify which sketch to edit by name.')
    if (sketch.visualEditingDisabled)
      return new Error('This sketch can only be edited in code.')
    return sketch
  }

  async function enterSketch(name: string) {
    const sketch = findSketch(name)
    if (sketch instanceof Error) return sketch
    actor.send({ type: 'Edit sketch solve', data: { artifactId: sketch.id } })
    try {
      await actor.until(
        (phase) => phase !== 'animating to existing sketch solve'
      )
    } catch {
      return new Error('The Modeling view closed during sketch entry.')
    }

    if (
      lifetime.aborted ||
      readOnly.peek() ||
      !actor.sketching.peek() ||
      actor.sketch.peek()?.sketchId !== sketch.sketchId
    )
      return new Error('Could not enter the requested sketch.')
  }

  // Use the view's filtered toolbar, including dropdown items. Its callbacks
  // handle constraint selections, dimensioning and construction differently.
  async function sketchToolbar(
    tool: string,
    name = '',
    isCurrent: () => boolean = () => true
  ): Promise<Error | undefined> {
    const reason = modelingDisabledReason()
    if (reason) return new Error(reason)
    if (!isCurrent() || readOnly.peek())
      return new Error('This sketch is no longer editable.')

    if (actor.pickingPlane.peek() && tool === 'cancel') {
      actor.send({ type: 'Cancel' })
      return
    }
    const editing = actor.sketching.peek()
    if (!editing) {
      const disabled = sketchDisabledReason()
      if (disabled) return new Error(disabled)
      if (tool === 'start' && !name) {
        actor.send({ type: 'Enter sketch', data: { forceNewSketch: true } })
        return
      }
    } else if (name) {
      const target = findSketch(name)
      if (target instanceof Error) return target
      if (target.sketchId !== actor.sketch.peek()?.sketchId)
        return new Error('Finish the current sketch before editing another.')
    }
    if (tool === 'edit') return editing ? undefined : enterSketch(name)
    if (tool === 'cancel' || tool === 'toolPicker') {
      if (!editing) return new Error('Open a sketch first.')
      actor.send(
        tool === 'cancel' ? { type: 'Cancel' } : { type: 'pick hovered tool' }
      )
      return
    }
    const button = sketchButtons.get(tool)
    if (
      !button ||
      (button.status !== 'available' && button.status !== 'experimental')
    )
      return new Error('That tool is unavailable in this sketch toolbar.')
    if (!editing) {
      if (tool === 'exit' || tool === 'construction')
        return new Error('Open a sketch first.')
      const error = await enterSketch(name)
      if (error) return error
    }

    const sketch = actor.sketch.peek()
    if (
      !isCurrent() ||
      modelingDisabledReason() ||
      readOnly.peek() ||
      !actor.sketching.peek() ||
      !sketch?.canEquipTool.peek() ||
      dialogOpen.peek()
    )
      return new Error('The sketch is no longer available.')
    if (
      button.sketchSolveToolName &&
      button.sketchSolveToolName === actor.activeTool.peek()
    )
      return
    if (tool === 'construction' && !sketch.selectedIds.peek().length)
      return new Error('Select sketch segments before toggling construction.')
    const props: ToolbarItemCallbackProps = {
      actions,
      sketch: readSketch(),
      isActive: false,
      keepSelection: false,
    }
    if (button.disabled?.(props))
      return new Error(
        'This toolbar action is disabled for the current selection.'
      )
    button.onClick(props)
    // The previous tool can still be disposing of its preview geometry.
    // Don't acknowledge the switch until the next tool owns the canvas.
    if (actor.sketch.peek()?.switchingTool.peek()) {
      try {
        const signal = AbortSignal.any([lifetime, AbortSignal.timeout(5000)])
        let stop: (() => void) | undefined
        let abort: (() => void) | undefined
        try {
          await new Promise<void>((resolve, reject) => {
            abort = () => reject(signal.reason)
            signal.throwIfAborted()
            signal.addEventListener('abort', abort, { once: true })
            stop = effect(() => {
              if (actor.activeTool.value === button.sketchSolveToolName)
                resolve()
            })
          })
        } finally {
          stop?.()
          if (abort) signal.removeEventListener('abort', abort)
        }
      } catch {
        return new Error('Could not activate the requested sketch tool.')
      }
    }
  }
  return sketchToolbar
}
