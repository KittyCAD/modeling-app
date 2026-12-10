import { createSolidGeometry } from '@src/lib/ifcSpike/solidGeometry'
import { computed, effect, signal, untracked } from '@preact/signals-core'
import { getAutomaticallyRenderEnabledFromSettings } from '@src/lib/automaticRendering'
import type { EditorViewHost } from '@src/lib/editors/registry/contract'
import type { Executor } from '@src/lib/executors/registry/contract'
import type { KclExecutionCapability } from '@src/lib/kcl/execution/executor'
import { readKclVersion } from '@src/lib/kcl/execution/nativeInputs'
import { acquireKclExecutionPolicy } from '@src/lib/kcl/modeling/executionPolicy'
import {
  createKclSession,
  type KclSession,
} from '@src/lib/kcl/modeling/session'
import {
  createKclViewExecution,
  type KclViewExecution,
} from '@src/lib/kcl/modeling/viewExecution'
import type { SceneExecutionSettings } from '@src/lib/kcl/scene/executionSettings'
import { openKclScene, type KclSceneResource } from '@src/lib/kcl/scene/open'
import { createScenePresentationPreferences } from '@src/lib/kcl/scene/presentationPreferences'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { SettingsRegistryService } from '@src/registry/contracts/settings'

export type ViewerDependencies = {
  settings: () => SettingsRegistryService
  nativeSettings: SceneExecutionSettings
  wasm: () => Promise<ModuleType>
  token: () => string | undefined
}

export function createTreeViewer(
  { onDispose }: EditorViewHost,
  executor: Executor,
  capability: KclExecutionCapability,
  deps: ViewerDependencies
) {
  const settings = deps.settings()
  const preferences = createScenePresentationPreferences(
    () => settings.current.value
  )
  onDispose(preferences.dispose)
  const local = computed(
    () => settings.current.value.modeling.useLocalRenderer.currentSignal.value
  )
  const revision = deps.nativeSettings.revision(() => local.value)
  const automatic = () =>
    getAutomaticallyRenderEnabledFromSettings(settings.current.value, {
      reactive: true,
    })
  let execution: KclViewExecution
  const session = createKclSession<KclSceneResource>(
    async (size, signal, onDisconnect) => {
      const wasm = deps.wasm()
      const version = await readKclVersion(
        executor.result(capability).peek().requested?.contents ??
          executor.editor.contents.peek(),
        wasm
      )
      if (signal.aborted) return new Error('Model Tree closed.')
      return openKclScene({
        wasm,
        settings,
        preferences,
        nativeSettings: deps.nativeSettings,
        token: deps.token(),
        presentation: local.peek() ? 'local' : 'streamed',
        size,
        signal,
        onDisconnect,
        kclVersion: version instanceof Error ? undefined : version,
      })
    },
    () => execution.refresh(automatic())
  )
  onDispose(session.dispose)
  execution = createKclViewExecution(
    executor,
    capability,
    session,
    () => revision.value,
    () => deps.nativeSettings.configuration.peek()
  )
  onDispose(execution.dispose)
  onDispose(
    acquireKclExecutionPolicy(
      executor,
      capability,
      execution,
      automatic,
      () => revision.value
    )
  )
  let lastLocal = local.peek()
  onDispose(
    effect(() => {
      if (local.value !== lastLocal) {
        lastLocal = local.value
        untracked(session.replaceScene)
      }
    })
  )
  const selection = createTreeSelection(session, execution)
  onDispose(() => selection.dispose())
  return { session, execution, selection }
}
export type TreeViewer = ReturnType<typeof createTreeViewer>

function createTreeSelection(session: KclSession, execution: KclViewExecution) {
  const selected = signal(new Set<string>())
  const error = signal<Error | undefined>(undefined)
  let request = 0
  const solids = computed(() => {
    const scene = session.resource.value
    if (!scene?.selection.model.value) return undefined
    return createSolidGeometry(scene.commands, (format) =>
      scene.runtime.exportModel(format)
    )
  })
  const stopModel = effect(() => {
    const scene = session.resource.value
    const model = scene?.selection.model.value
    request++
    selected.value = new Set()
    error.value = undefined
    if (model) untracked(() => scene?.selection.setFilter(['solid3d']))
  })
  const stopPicks = effect(() => {
    const scene = session.resource.value
    const picks = scene?.selection.selected.value ?? []
    const solidIds = new Set(
      picks.flatMap((p) =>
        p.reference.type === 'solid3d' ? [p.reference.solid3d_id] : []
      )
    )
    request++
    selected.value = solidIds
    error.value = undefined
  })
  return {
    selected,
    error,
    async exportGeometry(ids: string[], expected: string) {
      const scene = session.resource.peek()
      const state = execution.state.peek()
      if (
        !scene ||
        !state.result ||
        state.stale ||
        state.running ||
        state.error
      )
        return Promise.reject(
          new Error('Wait for the current model before exporting.')
        )
      const current = () => {
        const live = execution.state.peek()
        const snapshot = scene.runtime.sources.peek()
        const bytes = snapshot?.files.get(snapshot.src)
        return (
          !live.stale &&
          !live.running &&
          !live.error &&
          live.result === state.result &&
          session.resource.peek() === scene &&
          bytes &&
          new TextDecoder().decode(bytes) === expected
        )
      }
      if (!current())
        return Promise.reject(
          new Error('The model changed. Run the current KCL before exporting.')
        )
      const geometry = solids.peek()
      if (!geometry)
        return Promise.reject(new Error('Wait for the current scene.'))
      return geometry.exportGeometry(ids, () => !!current())
    },
    select(names: string[]) {
      const scene = session.resource.peek()
      const model = scene?.selection.model.peek()
      const state = execution.state.peek()
      if (
        !scene ||
        !model ||
        state.running ||
        state.stale ||
        state.error ||
        !state.result
      )
        return new Error('Wait for the current 3D model to finish rendering.')
      const ids = names
      const ticket = ++request
      const current = () =>
        request === ticket && scene.selection.model.peek() === model
      error.value = undefined
      const geometry = solids.peek()
      if (!geometry) return new Error('Wait for the current scene.')
      const projected =
        scene.presentation === 'local'
          ? geometry.highlightLocal(ids, current)
          : scene.commands.sendSceneCommand({
              type: 'modeling_cmd_req',
              cmd_id: crypto.randomUUID(),
              cmd: {
                type: 'select_entity',
                entities: ids.map((id) => ({
                  type: 'solid3d',
                  solid3d_id: id,
                })),
              },
            })
      void projected
        .then(() => {
          if (current()) selected.value = new Set(names)
        })
        .catch((cause) => {
          if (current())
            error.value =
              cause instanceof Error ? cause : new Error(String(cause))
        })
    },
    dispose() {
      request++
      stopPicks()
      stopModel()
    },
  }
}
