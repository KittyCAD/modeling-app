import { getAutomaticallyRenderEnabledFromSettings } from '@src/lib/automaticRendering'
import type {
  Editor,
  EditorResourceHost,
} from '@src/lib/editors/registry/contract'
import type { ExecutorsService } from '@src/lib/executors/registry/contract'
import type { KclExecutionCapability } from '@src/lib/kcl/execution/executor'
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

export function createGeometryBinding({
  capability,
  getExecutors,
  getSettings,
  getWasm,
  getToken,
  nativeSettings,
  attachRender,
}: {
  capability: KclExecutionCapability
  getExecutors: () => ExecutorsService
  getSettings: () => SettingsRegistryService
  getWasm: () => Promise<ModuleType>
  getToken: () => string | undefined
  nativeSettings: SceneExecutionSettings
  attachRender: (editor: Editor, render: () => Promise<void>) => () => void
}) {
  return ({ editor, onDispose }: EditorResourceHost) => {
    const lease = getExecutors().acquireExecutor(editor)
    if (isErr(lease)) return lease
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
        if (signal.aborted) return new Error('The geometry view closed')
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
    onDispose(session.dispose)
    viewExecution = createKclViewExecution(
      executor,
      capability,
      session,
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
    onDispose(attachRender(editor, () => executor.run(capability)))
    return { execution: viewExecution.state, session }
  }
}

export type BindGeometry = ReturnType<typeof createGeometryBinding>
