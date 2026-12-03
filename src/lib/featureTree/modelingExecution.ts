import {
  computed,
  effect,
  signal,
  type ReadonlySignal,
} from '@preact/signals-core'
import type { ExecState } from '@src/lang/wasm'
import type { Editor } from '@src/lib/editors/registry/contract'
import type { KclSourceSnapshot } from '@src/lib/kcl/execution/sources'
import type { KclViewExecutionState } from '@src/lib/kcl/modeling/viewExecution'
import type { KclSceneResource } from '@src/lib/kcl/scene/open'

interface DisplayedExecution {
  scene: KclSceneResource
  result: ExecState
  sources: KclSourceSnapshot
}

/** Retain the last displayed execution of this view across errors and scene replacement. */
export function observeFeatureTreeExecution({
  editor,
  scene,
  execution,
}: {
  editor: Editor
  scene: ReadonlySignal<KclSceneResource | undefined>
  execution: ReadonlySignal<KclViewExecutionState>
}) {
  const displayed = signal<DisplayedExecution | undefined>(undefined)
  const dispose = effect(() => {
    const current = scene.value
    const sources = current?.runtime.sources.value
    if (
      current &&
      sources &&
      !current.runtime.failed.value &&
      !current.runtime.executing.value
    )
      displayed.value = {
        scene: current,
        result: current.runtime.state.value,
        sources,
      }
  })
  const state = computed(() => {
    const current = scene.value
    const last = displayed.value
    const output = execution.value
    const running =
      output.running || (current?.runtime.executing.value ?? false)
    const input = last && last.sources.files.get(last.sources.src)
    const code = input ? new TextDecoder().decode(input) : editor.contents.value
    const stale =
      !last ||
      last.scene !== current ||
      code !== editor.contents.value ||
      output.stale ||
      !!output.error ||
      !!current?.runtime.failed.value
    return {
      displayed: last,
      code,
      running,
      error: output.error,
      stale,
      readOnly: stale || running || editor.readOnly.value,
    }
  })
  return { state, dispose }
}

export type ModelingFeatureTreeExecution = ReturnType<
  typeof observeFeatureTreeExecution
>['state']
