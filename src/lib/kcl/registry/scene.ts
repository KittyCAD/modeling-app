import {
  createKclViewExecution,
  type KclViewExecution,
} from '@src/lib/kcl/modeling/viewExecution'
import { acquireKclExecutionPolicy } from '@src/lib/kcl/modeling/executionPolicy'
import { getAutomaticallyRenderEnabledFromSettings } from '@src/lib/automaticRendering'
import { openKclScene } from '@src/lib/kcl/scene/open'
import {
  createKclSession,
  type KclSession,
} from '@src/lib/kcl/modeling/session'
import { createScenePresentationPreferences } from '@src/lib/kcl/scene/presentationPreferences'
import { ClientErrorCode, reportClientError } from '@src/lib/clientErrors'
import { SceneDisconnected } from '@src/lib/kcl/scene/recovery'
import { uuidv4 } from '@src/lib/utils'
import type { ScenePresentation } from '@src/lib/kcl/scene/connection'
import type { KclVersion } from '@rust/kcl-lib/bindings/KclVersion'
import { factory } from 'plankton'
import {
  signal,
  batch,
  effect,
  untracked,
  computed,
} from '@preact/signals-core'
import { isErr, reportRejection } from '@src/lib/trap'
import type { EditorAreaHost } from '@src/lib/editors/registry/contract'
import type { KclExecutionCapability } from '@src/lib/kcl/execution/executor'
import { readKclVersion } from '@src/lib/kcl/execution/nativeInputs'
import { observations as authInputs } from '@src/lib/auth/registry/contract'
import { observations as executorInputs } from '@src/lib/executors/registry/contract'
import { observations as settingsInputs } from '@src/registry/contracts/settings'
import { activePalette } from '@src/lib/themes/registry/contract'
import { observations as wasmInputs } from '@src/registry/contracts/wasm'
import { cameraCommands } from '@src/lib/kcl/registry/cameraCommands'
import { kclGeometryExtension } from '@src/lib/kcl/registry/geometry'
import { kclExecutionSettingsFactory } from '@src/lib/kcl/scene/executionSettingsRegistry'
import { createLocalExecutions } from '@src/lib/kcl/scene/localExecution'

/** Linked local viewports share geometry. Streamed views own their connections. Modeling adds editing
 * behavior separately so an inspection surface never installs sketch commands. */
export const sceneFactory = factory({
  key: 'kcl.viewport',
  dependencies: {
    auth: authInputs,
    executorsInput: executorInputs,
    settingsInput: settingsInputs,
    palette: activePalette,
    wasmInput: wasmInputs,
    camera: cameraCommands,
    bindGeometry: kclGeometryExtension,
    nativeSettings: kclExecutionSettingsFactory,
  },
  create: ({
    auth,
    executorsInput,
    settingsInput,
    palette,
    wasmInput,
    camera,
    bindGeometry,
    nativeSettings,
  }) => {
    const localExecutions = createLocalExecutions()
    const getWasm = () =>
      wasmInput.wasmPromiseFacet.value ??
      Promise.reject(new Error('Missing WASM promise registry value.'))
    function open(
      { editor, onDispose }: EditorAreaHost,
      capability: KclExecutionCapability,
      programVersion?: KclVersion
    ) {
      const executors = executorsInput.executorsService.required()
      const lease = executors.acquireExecutor(editor)
      if (isErr(lease)) return lease
      onDispose(lease.release)
      const { executor } = lease
      const settings = settingsInput.settingsService.required()
      const preferences = createScenePresentationPreferences(
        () => settings.current.value,
        palette
      )
      onDispose(preferences.dispose)
      const choosePresentation = (): ScenePresentation =>
        settings.current.value.modeling.useLocalRenderer.currentSignal.value
          ? 'local'
          : 'streamed'
      const presentation = signal(untracked(choosePresentation))
      const settingsRevision = nativeSettings.revision(
        () => presentation.value === 'local'
      )
      const viewId = uuidv4()
      let viewExecution: KclViewExecution | undefined
      const session: KclSession = createKclSession(
        async (size, signal, onDisconnect, connectionPolicy) => {
          const wasm = getWasm()
          const renderer = presentation.peek()
          const version =
            programVersion ??
            (await readKclVersion(
              executor.result(capability).peek().requested?.contents ??
                executor.editor.contents.peek(),
              wasm
            ))
          if (signal.aborted)
            return new Error('The KCL scene closed while opening')
          return openKclScene({
            wasm,
            settings,
            nativeSettings,
            preferences,
            token: auth.authService.current.value?.token.peek(),
            presentation: renderer,
            linked:
              renderer === 'local'
                ? {
                    executor,
                    localExecutions,
                    replaceScene: session.replaceScene,
                  }
                : undefined,
            kclVersion: isErr(version) ? undefined : version,
            size,
            signal,
            connectionPolicy,
            onDisconnect: (error) => {
              if (
                !(
                  error instanceof SceneDisconnected &&
                  error.details.reconnectRequested === true
                )
              )
                void reportClientError({
                  code: ClientErrorCode.EngineDisconnect,
                  message: error.message,
                  dedupeKey: `kcl-scene:${viewId}:${error.message}`,
                  extra: {
                    ...(error instanceof SceneDisconnected
                      ? error.details
                      : {}),
                    source: 'KclScene',
                    kclSourceLength: executor.editor.contents.peek().length,
                    viewId,
                    currentFileName: executor.editor.src.peek(),
                    renderer,
                  },
                })
              onDisconnect(error)
            },
          })
        },
        () =>
          viewExecution?.refresh(
            getAutomaticallyRenderEnabledFromSettings(settings.current.peek())
          ),
        () =>
          viewExecution?.state.peek().running ?? executor.output.peek().running
      )
      onDispose(session.dispose)
      viewExecution = createKclViewExecution(
        executor,
        capability,
        bindGeometry(session, 'interactive'),
        () => settingsRevision.value,
        () => nativeSettings.configuration.peek(),
        () => session.resource.value?.runtime.machineFailure.value
      )
      onDispose(viewExecution.dispose)
      // Source capture can be debounced or wait for imports. Interrupt stale
      // engine work as soon as the shared editor changes.
      onDispose(
        editor.subscribe((update) => {
          if (update.docChanged) session.resource.peek()?.runtime.interrupt()
        })
      )
      onDispose(
        acquireKclExecutionPolicy(
          executor,
          capability,
          viewExecution,
          () =>
            getAutomaticallyRenderEnabledFromSettings(settings.current.value, {
              reactive: true,
            }),
          () => settingsRevision.value
        )
      )
      // A new Promise can represent the same module during startup. Only a
      // replacement module invalidates the scene's native context.
      let sceneWasm = wasmInput.wasmPromiseFacet.peek()
      onDispose(
        effect(() => {
          const wasm = wasmInput.wasmPromiseFacet.value
          if (!wasm || sceneWasm === wasm) return
          let active = true
          void Promise.all([sceneWasm, wasm])
            .then(([previous, next]) => {
              if (!active) return
              sceneWasm = wasm
              if (previous !== next) session.replaceScene()
            })
            .catch(reportRejection)
          return () => {
            active = false
          }
        })
      )
      onDispose(
        effect(() => {
          const renderer = choosePresentation()
          untracked(() => {
            if (presentation.peek() === renderer) return
            // Publish the renderer and replace the attempt before native execution
            // observes the new revision. All views still lease the same executor.
            batch(() => {
              presentation.value = renderer
              session.replaceScene()
            })
          })
        })
      )

      const execution = viewExecution
      return {
        session,
        executor,
        settings,
        viewExecution: execution,
        attachCameraViewport: camera.attach,
        cameraShortcuts: camera.shortcuts,
        attachScene: (element: HTMLElement) => session.attach(element),
        error: computed(() => execution.state.value.error),
      }
    }
    return { exports: open }
  },
})
