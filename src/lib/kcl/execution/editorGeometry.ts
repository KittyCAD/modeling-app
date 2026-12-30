import {
  computed,
  effect,
  type Signal,
  signal,
  untracked,
} from '@preact/signals-core'
import { getAutomaticallyRenderEnabledFromSettings } from '@src/lib/automaticRendering'
import { createEditorCleanup } from '@src/lib/editors/lifecycle'
import type { Editor } from '@src/lib/editors/registry/contract'
import type {
  Executor,
  ExecutorsService,
} from '@src/lib/executors/registry/contract'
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
  getSettings: () => SettingsRegistryService | undefined
  getWasm: () => Promise<ModuleType> | undefined
  getToken: () => string | undefined
  nativeSettings: SceneExecutionSettings
  attachRender: (editor: Editor, render: () => Promise<void>) => () => void
}) {
  return (
    editor: Editor,
    onDispose: (dispose: () => void) => void,
    mode: 'read-only' | 'live' = 'read-only'
  ) => {
    const lease = getExecutors().acquireExecutor(editor, capability)
    if (isErr(lease)) {
      return lease
    }
    onDispose(lease.release)
    const { executor } = lease
    const revision = nativeSettings.revision(() => true)
    const available = () => !!getSettings() && !!getWasm()
    const readRevision = () => (available() ? revision.value : undefined)
    const automatic = () => {
      const settings = getSettings()
      return (
        !!settings &&
        !!getWasm() &&
        getAutomaticallyRenderEnabledFromSettings(settings.current.value, {
          reactive: true,
        })
      )
    }
    let viewExecution: KclViewExecution | undefined
    const session = createKclSession(
      async (size, signal, onDisconnect) => {
        const wasm = getWasm()
        const settings = getSettings()
        if (!wasm || !settings) {
          return new Error('KCL runtime is unavailable')
        }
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
      readRevision,
      () => (available() ? nativeSettings.configuration.peek() : undefined)
    )
    onDispose(viewExecution.dispose)
    onDispose(
      acquireKclExecutionPolicy(
        executor,
        capability,
        viewExecution,
        automatic,
        readRevision
      )
    )
    if (mode === 'live') {
      const view = viewExecution
      // A replacement connection cannot use the old native model, even if
      // the document did not change. Borrowers need only refresh their lease.
      let initialized = false
      onDispose(
        effect(() => {
          if (!available()) {
            return
          }
          void getToken()
          if (initialized) {
            untracked(() => {
              const connection = session.state.peek().type
              if (connection === 'preparing') {
                view.refresh(automatic())
              } else if (connection !== 'idle') {
                session.replaceScene()
              }
            })
          }
          initialized = true
        })
      )
      // A borrowed scene can close or move to another model before our source
      // changes. Reacquire geometry once without publishing a new file render.
      let recovering = false
      onDispose(
        effect(() => {
          if (!available()) {
            return
          }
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
      currentResult: computed(() => {
        const state = viewExecution.state.value
        return !state.running &&
          !state.stale &&
          !state.error &&
          state.result &&
          geometry.runtimeFor(state.result)
          ? state.result
          : undefined
      }),
      session,
      executor,
      runtimeFor: geometry.runtimeFor,
      render,
    }
  }
}

export function createLiveEditorGeometry(
  acquire: ReturnType<typeof createReadOnlyGeometry>,
  capability: KclExecutionCapability
) {
  type View = Exclude<ReturnType<typeof acquire>, Error>
  type Lease = {
    view: View
    signal: AbortSignal
    release: () => void
    consumers: number
  }
  const editors = new WeakMap<Editor, Signal<Lease | undefined>>()
  function slot(editor: Editor) {
    let entry = editors.get(editor)
    if (!entry) {
      entry = signal<Lease>()
      editors.set(editor, entry)
    }
    return entry
  }
  return {
    revision: (executor: Executor) => {
      const current = slot(executor.editor).value
      return current
        ? current.view.currentResult.value
        : executor.input(capability).value?.revision
    },
    current(editor: Editor): Pick<Lease, 'view' | 'signal'> | undefined {
      return slot(editor).peek()
    },
    acquire(editor: Editor, onDispose: Parameters<typeof acquire>[1]) {
      const entry = slot(editor)
      let lease = entry.peek()
      if (!lease) {
        const cleanup = createEditorCleanup()
        const view = acquire(editor, cleanup.onDispose, 'live')
        if (isErr(view)) {
          cleanup.dispose()
          return view
        }
        const lifetime = new AbortController()
        cleanup.onDispose(() =>
          lifetime.abort(new Error('Live KCL geometry closed.'))
        )
        lease = {
          view,
          signal: lifetime.signal,
          consumers: 0,
          release: cleanup.dispose,
        }
        entry.value = lease
      }
      const owner = lease
      owner.consumers++
      onDispose(() => {
        if (--owner.consumers === 0) {
          entry.value = undefined
          owner.release()
        }
      })
      return owner.view
    },
  }
}
