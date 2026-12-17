import { computed } from '@preact/signals-core'
import type { DrawingDocument } from '@src/lib/kcl/drawings/placement'
import { createElement } from 'react'
import fsZds from '@src/lib/fs-zds'
import {
  DrawingsView,
  type DrawingDraft,
} from '@src/lib/kcl/drawings/DrawingsView'
import { getAutomaticallyRenderEnabledFromSettings } from '@src/lib/automaticRendering'
import type { Editor } from '@src/lib/editors/registry/contract'
import { defineEditorArea } from '@src/lib/editors/areas'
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

export function defineDrawingsArea({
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
  return defineEditorArea(({ editor, onDispose }) => {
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
        if (signal.aborted) return new Error('The Drawings view closed')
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
    const exportGlb = async () => {
      const scene = session.resource.peek()
      if (!scene) return
      const files = await scene.runtime.exportModel({
        type: 'gltf',
        storage: 'binary',
        presentation: 'compact',
        tessellation: { mode: 'visual' },
        extras: ['geometry_uuids'],
      })
      const file = files?.find(({ name }) => name.endsWith('.glb'))
      if (!file) return new Error('ZDS could not export a mesh for this model.')
      const path = editor.src.peek()
      const name = path ? fsZds.basename(path) : 'Model'
      const title =
        path && name === 'main.kcl'
          ? fsZds.basename(fsZds.dirname(path))
          : name.replace(/\.kcl$/i, '')
      return new File([new Uint8Array(file.contents)], title + '.glb')
    }
    const draft: DrawingDraft = { sheets: new Map() }
    const drawingDocument = computed<DrawingDocument | undefined>(() => {
      const runtime = session.resource.value?.runtime
      const snapshot = runtime?.sources.value
      const program = runtime?.ast.value
      if (!runtime || !snapshot || !program) return
      const bytes = snapshot.files.get(fsZds.join(snapshot.src))
      if (!bytes) return
      return {
        source: new TextDecoder().decode(bytes),
        program,
        variables: runtime.state.value.variables,
      }
    })
    return {
      execution: viewExecution.state,
      session,
      exportGlb,
      draft,
      drawingDocument,
      editor,
    }
  })({
    id: 'drawings.sheet',
    label: 'Drawings',
    icon: 'file',
    independentSurface: true,
    matches: ({ languageId }) => languageId === 'kcl',
    Component: ({ context }) => createElement(DrawingsView, context),
  })
}
