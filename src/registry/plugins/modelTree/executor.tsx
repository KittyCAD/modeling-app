import { useState } from 'react'
import { effect, untracked } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import type { ExecState, Program } from '@src/lang/wasm'
import type { Editor } from '@src/lib/editors/registry/contract'
import { defineEditorView } from '@src/lib/editors/views'
import { acquireAutomaticExecution } from '@src/lib/executors/automatic'
import { executionContext } from '@src/lib/executors/context'
import {
  defineExecutorCapability,
  type Executor,
  type ExecutorsService,
  type ExecutorRunContext,
} from '@src/lib/executors/registry/contract'
import type { KclExecutionCapability } from '@src/lib/kcl/execution/executor'
import type { KclSourceSnapshot } from '@src/lib/kcl/execution/sources'
import { readKclVersion } from '@src/lib/kcl/execution/nativeInputs'
import { getAutomaticallyRenderEnabledFromSettings } from '@src/lib/automaticRendering'
import { KclConnectionStatus } from '@src/lib/kcl/modeling/KclConnectionStatus'
import { createKclSession } from '@src/lib/kcl/modeling/session'
import type { SceneExecutionSettings } from '@src/lib/kcl/scene/executionSettings'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { SettingsRegistryService } from '@src/registry/contracts/settings'
import { ModelTreeSurface } from './ModelTreeSurface'
import { openKclGeometryExecution } from '@src/lib/kcl/scene/open'
import { exportSolidGeometry } from './solidGeometry'

type TreeOutput = {
  sources: KclSourceSnapshot
  model: ExecState
  program: Program | null
  sourceRun?: symbol
  revision: string
}

export function createIfcExecutor(deps: {
  getExecutors: () => ExecutorsService
  getSource: () => KclExecutionCapability | undefined
  settings: () => SettingsRegistryService
  nativeSettings: SceneExecutionSettings
  wasm: () => Promise<ModuleType>
  token: () => string | undefined
  attachRender: (editor: Editor, render: () => Promise<void>) => () => void
}) {
  function createSession(executor: Executor) {
    return createKclSession(
      async (size, signal, onDisconnect) => {
        const wasm = deps.wasm()
        const version = await readKclVersion(
          executor.result(capability).peek().requested?.contents ??
            executor.editor.contents.peek(),
          wasm
        )
        if (signal.aborted) return new Error('Model Tree closed.')
        return openKclGeometryExecution({
          wasm,
          settings: deps.settings(),
          nativeSettings: deps.nativeSettings,
          token: deps.token(),
          size,
          signal,
          onDisconnect,
          kclVersion: version instanceof Error ? undefined : version,
        })
      },
      () => {
        void executor.run(capability)
      },
      undefined,
      { width: 256, height: 256 }
    )
  }
  type TreeSession = ReturnType<typeof createSession>
  const documents = new WeakMap<
    Executor,
    { session: TreeSession; views: number; stop: () => void }
  >()
  const capability = defineExecutorCapability({
    id: 'kcl.model-tree',
    matches: ({ languageId }) => languageId === 'kcl',
    revision: deps.nativeSettings.executeRevision,
    async execute(
      contents: string,
      ctx: ExecutorRunContext
    ): Promise<TreeOutput | Error> {
      const kcl = deps.getSource()
      if (!kcl) return new Error('KCL execution is unavailable.')
      const captured = ctx.executor.result(kcl).peek()
      const cached =
        !captured.stale &&
        captured.input?.contents === contents &&
        captured.input.src === ctx.src
          ? captured.data
          : undefined
      const revision = deps.nativeSettings.executeRevision.peek()
      const configuration = deps.nativeSettings.configuration.peek()
      const source = cached ?? (await kcl.execute(contents, ctx))
      if (source instanceof Error) return source
      if (ctx.signal.aborted) return new Error('Model Tree closed.')
      const active = documents.get(ctx.executor)
      const session = active?.session ?? createSession(ctx.executor)
      try {
        const result = await session.execute(
          source.sources,
          ctx.signal,
          configuration
        )
        if (result instanceof Error) return result
        return {
          sources: source.sources,
          model: result.result,
          program: session.resource.peek()?.runtime.ast.peek() ?? null,
          revision,
          sourceRun: cached ? captured.completed : undefined,
        }
      } finally {
        if (!active) session.dispose()
      }
    },
  })
  function openDocument(executor: Executor, kcl: KclExecutionCapability) {
    let doc = documents.get(executor)
    if (!doc) {
      const session = createSession(executor)
      doc = { session, views: 0, stop: () => {} }
      documents.set(executor, doc)
      const automatic = () =>
        getAutomaticallyRenderEnabledFromSettings(
          deps.settings().current.value,
          { reactive: true }
        )
      const releaseAuto = acquireAutomaticExecution(executor, kcl, automatic)
      const render = () => executor.run(kcl)
      const releaseRender = deps.attachRender(executor.editor, render)
      let lastRun: symbol | undefined
      let lastRevision: string | undefined
      const stop = effect(() => {
        const source = executor.result(kcl).value
        const revision = deps.nativeSettings.executeRevision.value
        const enabled = automatic()
        if (!source.completed || source.running || source.stale || source.error)
          return
        if (
          lastRun === source.completed &&
          (!enabled || revision === lastRevision)
        )
          return
        lastRun = source.completed
        lastRevision = revision
        untracked(() => {
          void executor.run(capability)
        })
      })
      const source = executor.result(kcl).peek()
      if ((!source.completed || source.stale) && !source.running) void render()
      doc.stop = () => {
        stop()
        releaseRender()
        releaseAuto()
        session.dispose()
      }
    }
    doc.views++
    const owner = doc
    return {
      session: owner.session,
      close: () => {
        if (--owner.views === 0) {
          documents.delete(executor)
          owner.stop()
        }
      },
    }
  }
  const bind = executionContext(capability, deps.getExecutors)
  const view = defineEditorView((host) => {
    const source = deps.getSource()
    if (!source) return new Error('KCL execution is unavailable.')
    const binding = bind(host)
    if (binding instanceof Error) return binding
    const doc = openDocument(binding.executor, source)
    host.onDispose(doc.close)
    return {
      ...binding,
      source: binding.executor.result(source),
      session: doc.session,
    }
  })({
    id: capability.id,
    label: 'Model Tree',
    priority: -100,
    matches: capability.matches,
    Component: function TreeWorkspace({ context }) {
      useSignals()
      const { executor, session } = context
      const result = context.result.value
      const captured = context.source.value
      const data = result.data
      const [selected, setSelected] = useState<{
        model: ExecState
        ids: Set<string>
      }>()
      const resource = session.resource.value
      const current = () => {
        const live = context.result.value
        const source = context.source.value
        return (
          !!data &&
          live.data === data &&
          !live.running &&
          !live.stale &&
          !live.error &&
          !source.running &&
          !source.stale &&
          !source.error &&
          source.completed === data.sourceRun &&
          deps.nativeSettings.executeRevision.value === data.revision &&
          !!resource?.isConnected() &&
          session.resource.value === resource &&
          resource.runtime.state.value === data.model
        )
      }
      const error = captured.error ?? result.error
      const connection = session.state.value.type
      if (
        connection === 'error' ||
        connection === 'idle' ||
        (connection === 'connecting' && !error)
      )
        return (
          <div className="relative h-full w-full">
            <KclConnectionStatus session={session} />
          </div>
        )
      return (
        <ModelTreeSurface
          source={result.contents}
          program={data?.program ?? undefined}
          variables={data?.model.variables}
          executionError={error}
          stale={!current()}
          readOnly={executor.editor.readOnly.value}
          save={(changes) => {
            if (!current() || executor.editor.readOnly.peek())
              return new Error('Wait for the current KCL before editing.')
            executor.editor.dispatch({ changes })
          }}
          exportGeometry={async (items) => {
            if (!resource || !current())
              return Promise.reject(
                new Error('Wait for the current model before exporting.')
              )
            return exportSolidGeometry(
              resource.runtime.exportModel,
              items.flatMap((item) => (item.body ? [item.body] : [])),
              current
            )
          }}
          selectedBodies={
            selected && selected.model === data?.model
              ? selected.ids
              : new Set()
          }
          selectBodies={(ids) => {
            if (data) setSelected({ model: data.model, ids: new Set(ids) })
          }}
        />
      )
    },
  })
  return { capability, view }
}
