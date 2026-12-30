import {
  computed,
  effect,
  signal,
  type ReadonlySignal,
} from '@preact/signals-core'
import { KCLError, KclParseFailure } from '@src/lang/errors'
import {
  countOperations,
  emptyOperationsByModule,
  type ExecState,
  type Program,
} from '@src/lang/wasm'
import type { Editor } from '@src/lib/editors/registry/contract'
import type { KclSourceSnapshot } from '@src/lib/kcl/execution/sources'
import type { KclViewExecutionState } from '@src/lib/kcl/modeling/viewExecution'
import type { KclSceneResource } from '@src/lib/kcl/scene/open'

interface DisplayedExecution {
  result: ExecState
  program: Program | null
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
  const displayed = signal<
    { scene: KclSceneResource; snapshot: DisplayedExecution } | undefined
  >(undefined)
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
        snapshot: {
          result: current.runtime.state.value,
          program: current.runtime.ast.value,
          sources,
        },
      }
  })
  const state = computed(() => {
    const current = scene.value
    const last = displayed.value?.snapshot
    const output = execution.value
    const document = editor.contents.value
    const running =
      output.running || (current?.runtime.executing.value ?? false)
    const failedInput = output.failedSources?.files.get(
      output.failedSources.src
    )
    const failure =
      !running &&
      failedInput &&
      new TextDecoder().decode(failedInput) === document &&
      output.failedSources &&
      output.error
        ? { sources: output.failedSources, error: output.error }
        : undefined
    const partial =
      failure?.error instanceof KCLError &&
      countOperations(failure.error.operations) > 0
        ? { sources: failure.sources, operations: failure.error.operations }
        : undefined
    const rows =
      partial ??
      (last && {
        sources: last.sources,
        operations: last.result.operations,
      })
    const input = rows?.sources.files.get(rows.sources.src)
    const code = input ? new TextDecoder().decode(input) : document
    const parseFailure =
      failure?.error instanceof KclParseFailure
        ? { sources: failure.sources, error: failure.error }
        : undefined
    const stale =
      !last ||
      displayed.value?.scene !== current ||
      code !== document ||
      output.stale ||
      !!output.error ||
      !!current?.runtime.failed.value
    const documentReadOnly = editor.readOnly.value
    return {
      displayed: last,
      program: partial ? null : last?.program,
      documentReadOnly,
      operations: rows?.operations ?? emptyOperationsByModule(),
      parseFailure,
      code,
      running,
      error: output.failedSources ? failure?.error : output.error,
      stale,
      readOnly: stale || running || documentReadOnly,
    }
  })
  return { state, dispose }
}

export type ModelingFeatureTreeExecution = ReturnType<
  typeof observeFeatureTreeExecution
>['state']
