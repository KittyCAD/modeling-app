import { useState } from 'react'
import { useSignals } from '@preact/signals-react/runtime'
import type { ReadonlySignal } from '@preact/signals-core'
import type { Editor } from '@src/lib/editors/registry/contract'
import { defineEditorView } from '@src/lib/editors/views'
import { executionContext } from '@src/lib/executors/context'
import type {
  ExecutorsService,
  ExecutorCapability,
} from '@src/lib/executors/registry/contract'
import {
  createKclExecution,
  type KclSourceLoader,
} from '@src/lib/kcl/execution/executor'
import { readKclVersion } from '@src/lib/kcl/execution/nativeInputs'
import { getAutomaticallyRenderEnabledFromSettings } from '@src/lib/automaticRendering'
import { acquireKclExecutionPolicy } from '@src/lib/kcl/modeling/executionPolicy'
import { KclConnectionStatus } from '@src/lib/kcl/modeling/KclConnectionStatus'
import { createKclSession } from '@src/lib/kcl/modeling/session'
import {
  createKclViewExecution,
  type KclViewExecution,
} from '@src/lib/kcl/modeling/viewExecution'
import type { SceneExecutionSettings } from '@src/lib/kcl/scene/executionSettings'
import { openKclGeometryExecution } from '@src/lib/kcl/scene/open'
import { ModelTreeSurface } from '@src/lib/ifcSpike/ModelTreeSurface'
import { createSolidGeometry } from '@src/lib/ifcSpike/solidGeometry'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { SettingsRegistryService } from '@src/registry/contracts/settings'

export function createIfcExecutor(
  getExecutors: () => ExecutorsService,
  dependencies: {
    captureSources: KclSourceLoader
    revision: ReadonlySignal<unknown>
    settings: () => SettingsRegistryService
    nativeSettings: SceneExecutionSettings
    wasm: () => Promise<ModuleType>
    token: () => string | undefined
    attachRender: (
      editor: Editor,
      render: () => Promise<void>,
      capability: ExecutorCapability
    ) => () => void
  }
) {
  const { capability } = createKclExecution(
    dependencies.captureSources,
    dependencies.revision,
    'kcl.model-tree'
  )
  const bind = executionContext(capability, getExecutors)
  const view = defineEditorView((host) => {
    const tree = bind(host)
    if (tree instanceof Error) return tree
    const { executor } = tree
    const settings = dependencies.settings()
    const nativeSettings = dependencies.nativeSettings
    const revision = nativeSettings.executeRevision
    const automatic = () =>
      getAutomaticallyRenderEnabledFromSettings(settings.current.value, {
        reactive: true,
      })
    let execution: KclViewExecution
    const session = createKclSession(
      async (size, signal, onDisconnect) => {
        const wasm = dependencies.wasm()
        const version = await readKclVersion(
          executor.result(capability).peek().requested?.contents ??
            host.editor.contents.peek(),
          wasm
        )
        if (signal.aborted) return new Error('Model Tree closed.')
        return openKclGeometryExecution({
          wasm,
          settings,
          nativeSettings,
          token: dependencies.token(),
          size,
          signal,
          onDisconnect,
          kclVersion: version instanceof Error ? undefined : version,
        })
      },
      () => execution.refresh(automatic()),
      undefined,
      { width: 256, height: 256 }
    )
    host.onDispose(session.dispose)
    execution = createKclViewExecution(
      executor,
      capability,
      session,
      () => revision.value,
      () => nativeSettings.configuration.peek()
    )
    host.onDispose(execution.dispose)
    host.onDispose(
      acquireKclExecutionPolicy(
        executor,
        capability,
        execution,
        automatic,
        () => revision.value
      )
    )
    host.onDispose(
      dependencies.attachRender(
        host.editor,
        () => executor.run(capability),
        capability
      )
    )
    return { ...tree, session, execution }
  })({
    id: capability.id,
    label: 'Model Tree',
    priority: -100,
    matches: capability.matches,
    Component: function TreeWorkspace({ context }) {
      useSignals()
      const { session, execution, executor } = context
      const result = context.result.value
      const state = execution.state.value
      const resource = session.resource.value
      const [selected, setSelected] = useState<{
        result: typeof state.result
        ids: Set<string>
      }>()
      const stale = state.running || state.stale || !!state.error
      const current = () => {
        const live = execution.state.peek()
        return (
          !live.running &&
          !live.stale &&
          !live.error &&
          live.result === state.result &&
          session.resource.peek() === resource &&
          !!resource?.isConnected() &&
          context.result.peek().input === result.input &&
          executor.editor.contents.peek() === result.contents
        )
      }
      const connection = session.state.value.type
      if (
        connection === 'error' ||
        connection === 'idle' ||
        (connection === 'connecting' && !state.error)
      )
        return (
          <div className="relative h-full w-full">
            <KclConnectionStatus session={session} />
          </div>
        )
      return (
        <ModelTreeSurface
          source={result.contents}
          program={resource?.runtime.ast.value ?? undefined}
          variables={state.result?.variables}
          executionError={result.error ?? state.error}
          stale={stale}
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
            const geometry = createSolidGeometry(
              resource.commands,
              resource.runtime.exportModel
            )
            return geometry.exportGeometry(
              items.flatMap((i) => (i.body ? [i.body] : [])),
              current
            )
          }}
          selectedBodies={
            selected && selected.result === state.result
              ? selected.ids
              : new Set()
          }
          selectBodies={(ids) => {
            setSelected({ result: state.result, ids: new Set(ids) })
          }}
        />
      )
    },
  })
  return { capability, view }
}
