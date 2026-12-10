import { isArray } from '@src/lib/utils'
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
import { isModelingResponse } from '@src/lib/kcSdkGuards'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { SettingsRegistryService } from '@src/registry/contracts/settings'

export type ViewerDependencies = {
  source: KclExecutionCapability
  settings: () => SettingsRegistryService
  nativeSettings: SceneExecutionSettings
  wasm: () => Promise<ModuleType>
  token: () => string | undefined
}

export function createTreeViewer(
  { onDispose }: EditorViewHost,
  executor: Executor,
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
    deps.source,
    session,
    () => revision.value,
    () => deps.nativeSettings.configuration.peek()
  )
  onDispose(execution.dispose)
  onDispose(
    acquireKclExecutionPolicy(
      executor,
      deps.source,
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
  let children = new Map<string, Promise<string[]>>()
  const stopModel = effect(() => {
    const scene = session.resource.value
    const model = scene?.selection.model.value
    request++
    children = new Map()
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
  function resolveChildren(scene: KclSceneResource, id: string) {
    let found = children.get(id)
    if (!found) {
      const cache = children
      found = scene.commands
        .sendSceneCommand({
          type: 'modeling_cmd_req',
          cmd_id: crypto.randomUUID(),
          cmd: { type: 'entity_get_all_child_uuids', entity_id: id },
        })
        .then((reply) => {
          const message = isArray(reply) ? reply[0] : reply
          if (message && isModelingResponse(message)) {
            const result = message.resp.data.modeling_response
            if (result.type === 'entity_get_all_child_uuids')
              return result.data.entity_ids
          }
          return Promise.reject(
            new Error(
              'Could not resolve solid ' +
                id +
                ': ' +
                (message && 'errors' in message
                  ? JSON.stringify(message.errors)
                  : (JSON.stringify(message)?.slice(0, 180) ??
                    'no engine reply'))
            )
          )
        })
        .catch((cause) => {
          cache.delete(id)
          return Promise.reject(cause)
        })
      cache.set(id, found)
    }
    return found
  }
  async function project(
    scene: KclSceneResource,
    ids: string[],
    current: () => boolean
  ) {
    if (scene.presentation === 'streamed') {
      await scene.commands.sendSceneCommand({
        type: 'modeling_cmd_req',
        cmd_id: crypto.randomUUID(),
        cmd: {
          type: 'select_entity',
          entities: ids.map((id) => ({ type: 'solid3d', solid3d_id: id })),
        },
      })
      return
    }
    // Local mesh primitives carry face and edge UUIDs. Resolve them from this execution's solid.
    const members = await Promise.all(
      ids.map((id) => resolveChildren(scene, id))
    )
    if (!current()) return
    await scene.commands.sendSceneCommand({
      type: 'modeling_cmd_req',
      cmd_id: crypto.randomUUID(),
      cmd: { type: 'select_clear' },
    })
    if (!current() || !members.length) return
    await scene.commands.sendSceneCommand({
      type: 'modeling_cmd_req',
      cmd_id: crypto.randomUUID(),
      cmd: { type: 'select_add', entities: [...new Set(members.flat())] },
    })
  }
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
      const owners = new Map<string, string>()
      for (const id of ids) {
        for (const child of await resolveChildren(scene, id)) {
          const existing = owners.get(child)
          if (existing && existing !== id)
            return Promise.reject(
              new Error('Two solids share an exported entity.')
            )
          owners.set(child, id)
        }
      }
      const files = await scene.runtime.exportModel({
        type: 'gltf',
        storage: 'binary',
        presentation: 'compact',
        tessellation: { mode: 'visual' },
        extras: ['geometry_uuids'],
      })
      const glb = files?.find((file) => file.name.endsWith('.glb'))
      if (!glb || !current())
        return Promise.reject(
          new Error('The current scene could not be exported.')
        )
      const { readGeometry } = await import('@src/lib/ifcSpike/geometry')
      return readGeometry(glb.contents, owners)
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
      void project(scene, ids, current)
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
      children.clear()
    },
  }
}
