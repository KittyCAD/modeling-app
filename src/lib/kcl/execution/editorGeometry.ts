import { effect, untracked } from '@preact/signals-core'
import { getAutomaticallyRenderEnabledFromSettings } from '@src/lib/automaticRendering'
import type { Editor } from '@src/lib/editors/registry/contract'
import type { ExecutorsService } from '@src/lib/executors/registry/contract'
import type { KclExecutionCapability } from '@src/lib/kcl/execution/executor'
import type { BindGeometry } from '@src/lib/kcl/execution/geometry'
import { readKclVersion } from '@src/lib/kcl/execution/nativeInputs'
import { acquireKclExecutionPolicy } from '@src/lib/kcl/modeling/executionPolicy'
import { createKclSession } from '@src/lib/kcl/modeling/session'
import {
  createKclViewExecution,
  type KclViewExecution,
} from '@src/lib/kcl/modeling/viewExecution'
import type { SceneExecutionSettings } from '@src/lib/kcl/scene/executionSettings'
import { openKclGeometryExecution } from '@src/lib/kcl/scene/open'
import { isErr } from '@src/lib/trap'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { SettingsRegistryService } from '@src/registry/contracts/settings'

/** Read-only views follow the shared executor. Opening a geometry-only
 * connection is deferred until no matching evaluation can serve a request. */
export function createReadOnlyGeometry({
  bind,
  capability,
  getExecutors,
  getSettings,
  getWasm,
  getToken,
  nativeSettings,
  attachRender,
}: {
  bind: BindGeometry
  capability: KclExecutionCapability
  getExecutors: () => ExecutorsService
  getSettings: () => SettingsRegistryService
  getWasm: () => Promise<ModuleType>
  getToken: () => string | undefined
  nativeSettings: SceneExecutionSettings
  attachRender: (editor: Editor, render: () => Promise<void>) => () => void
}) {
  return (
    editor: Editor,
    onDispose: (dispose: () => void) => void,
    mode: 'read-only' | 'live' = 'read-only'
  ) => {
    const lease = getExecutors().acquireExecutor(editor)
    if (isErr(lease)) {
      return lease
    }
    onDispose(lease.release)
    const { executor } = lease
    const settings = getSettings()
    const revision = nativeSettings.revision(() => true)
    const automatic = () =>
      getAutomaticallyRenderEnabledFromSettings(settings.current.value, {
        reactive: true,
      })
    let viewExecution: KclViewExecution | undefined
    const session = createKclSession(
      async (size, signal, onDisconnect) => {
        const wasm = getWasm()
        const version = await readKclVersion(
          executor.result(capability).peek().requested?.contents ??
            editor.contents.peek(),
          wasm
        )
        if (signal.aborted) {
          return new Error('The geometry consumer closed')
        }
        return openKclGeometryExecution({
          wasm,
          settings,
          nativeSettings,
          token: getToken(),
          size,
          signal,
          onDisconnect,
          kclVersion: isErr(version) ? undefined : version,
        })
      },
      () => viewExecution?.refresh(automatic()),
      undefined,
      { width: 256, height: 256 }
    )
    const geometry = bind(session, mode)
    viewExecution = createKclViewExecution(
      executor,
      capability,
      geometry,
      () => revision.value,
      () => nativeSettings.configuration.peek()
    )
    onDispose(viewExecution.dispose)
    onDispose(
      acquireKclExecutionPolicy(
        executor,
        capability,
        viewExecution,
        automatic,
        () => revision.value
      )
    )
    if (mode === 'live') {
      // A borrowed scene can close or move to another model before our source
      // changes. Reacquire geometry once without publishing a new file render.
      const view = viewExecution
      let recovering = false
      onDispose(
        effect(() => {
          const state = view.state.value
          if (state.stale || state.running || state.error || !state.result) {
            return
          }
          if (geometry.runtimeFor(state.result)) {
            recovering = false
            return
          }
          const connection = session.state.value.type
          if (recovering || connection === 'idle' || connection === 'error') {
            return
          }
          recovering = true
          untracked(() => view.refresh())
        })
      )
    }
    const render = () => executor.run(capability)
    onDispose(attachRender(editor, render))
    return {
      execution: viewExecution.state,
      session,
      executor,
      runtimeFor: geometry.runtimeFor,
      render,
    }
  }
}
