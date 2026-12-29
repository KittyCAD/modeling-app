import { useSignals } from '@preact/signals-react/runtime'
import { defineEditorArea } from '@src/lib/editors/areas'
import { acquireAutomaticExecution } from '@src/lib/executors/automatic'
import { executionContext } from '@src/lib/executors/context'
import {
  defineExecutorCapability,
  type ExecutorRunContext,
  type ExecutorsService,
} from '@src/lib/executors/registry/contract'
import { KclConnectionStatus } from '@src/lib/kcl/modeling/KclConnectionStatus'
import type { LiveEditorGeometry } from '@src/lib/kcl/registry/contract'
import { readKclModel } from '@src/lib/modelTree/kcl'
import { ModelTreeSurface } from '@src/lib/modelTree/ModelTreeSurface'
import { exportSolidGeometry } from '@src/lib/modelTree/solidGeometry'
import { isErr } from '@src/lib/trap'

export function createIfcExecutor(
  geometry: LiveEditorGeometry | undefined,
  getExecutors: () => ExecutorsService
) {
  const unavailable = () => new Error('KCL execution is unavailable.')
  const capability = defineExecutorCapability({
    id: 'kcl.model-tree',
    matches: ({ languageId }) => languageId === 'kcl',
    revision: geometry?.evaluation.revision,
    async execute(_contents: string, { requireResult }: ExecutorRunContext) {
      if (!geometry) return unavailable()
      const result = await requireResult(geometry.evaluation)
      if (isErr(result)) return result
      return { ...result, items: readKclModel(result.model.variables) }
    },
  })
  const bindExecution = executionContext(capability, getExecutors)
  const area = defineEditorArea((host) => {
    const { editor, onDispose } = host
    if (!geometry) {
      return unavailable()
    }
    const execution = bindExecution(host)
    if (isErr(execution)) {
      return execution
    }
    const view = geometry.acquire(editor, onDispose)
    if (isErr(view)) {
      return view
    }
    onDispose(
      acquireAutomaticExecution(
        view.executor,
        capability,
        () => !!view.currentResult.value
      )
    )
    return { ...view, result: execution.result }
  })({
    id: capability.id,
    label: 'Model Tree',
    icon: 'fileExplorer',
    priority: -100,
    enabled: () => !!geometry,
    matches: capability.matches,
    Component: function TreeWorkspace({ context, editor }) {
      useSignals()
      const { executor, session, execution } = context
      const result = context.result.value
      const state = execution.value
      const data = result.data
      const liveModel = data && context.access(data.model)
      const current = () => {
        const live = executor.result(capability).value
        return (
          !!data &&
          live.data === data &&
          !live.running &&
          !live.stale &&
          !live.error &&
          !!liveModel &&
          liveModel.current()
        )
      }
      const error = state.error ?? result.error
      const connection = session.state.value.type
      const reconnect =
        connection === 'error' ||
        connection === 'idle' ||
        (connection === 'connecting' && !error)
      return (
        <ModelTreeSurface
          source={result.contents}
          sources={data?.sources}
          current={current}
          program={liveModel?.program}
          items={data?.items}
          executionError={error}
          connection={
            reconnect ? <KclConnectionStatus session={session} /> : undefined
          }
          stale={!current()}
          needsRender={state.stale && !state.running && !result.running}
          readOnly={editor.readOnly.value}
          save={(changes) => {
            if (!current() || editor.readOnly.peek()) {
              return new Error('Wait for the current KCL before editing.')
            }
            editor.dispatch({ changes })
          }}
          exportGeometry={(items, signal) => {
            if (!liveModel || !current()) {
              return Promise.reject(
                new Error('Wait for the current model before exporting.')
              )
            }
            return exportSolidGeometry(
              liveModel.exportModel,
              items.flatMap((item) => (item.body ? [item.body] : [])),
              () => !signal.aborted && current()
            )
          }}
        />
      )
    },
  })
  return { capability, area }
}
