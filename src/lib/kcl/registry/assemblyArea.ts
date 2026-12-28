import { computed, type ReadonlySignal, signal } from '@preact/signals-core'
import { getAutomaticallyRenderEnabledFromSettings } from '@src/lib/automaticRendering'
import type { Editor } from '@src/lib/editors/registry/contract'
import type { PreviewCache } from '@src/lib/kcl/previews/cache'
import { defineEditorArea } from '@src/lib/editors/areas'
import { executionContext } from '@src/lib/executors/context'
import {
  defineExecutorCapability,
  type ExecutorRunContext,
  type ExecutorsService,
} from '@src/lib/executors/registry/contract'
import { loadVertical } from '@src/lib/kcl/assemblyMap/loadVertical'
import { assemblyFileReader } from '@src/lib/kcl/assemblyMap/importGraph'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import fsZds from '@src/lib/fs-zds'
import type { SceneExecutionSettings } from '@src/lib/kcl/scene/executionSettings'
import type {
  ProjectSessionService,
  ProjectSourcesService,
} from '@src/lib/projectSession/next/contract'
import { isErr } from '@src/lib/trap'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { SettingsRegistryService } from '@src/registry/contracts/settings'
import { createElement, createRef } from 'react'
import { VerticalView } from '@src/lib/kcl/assemblyMap/VerticalView'
import {
  readPreviewIndex,
  type VerticalState,
} from '@src/lib/kcl/assemblyMap/vertical'

export function createVerticalAssembly({
  previewCache,
  attachRender,
  sources,
  getFiles,
  getWasm,
  getExecutors,
  getProjects,
  getSettings,
  nativeSettings,
  getToken,
}: {
  previewCache: ReadonlySignal<PreviewCache | undefined>
  attachRender: (
    editor: Editor,
    run: () => Promise<void>,
    id: string
  ) => () => void
  sources: ProjectSourcesService
  getFiles: () => FileOperationsRegistryService
  getWasm: () => Promise<ModuleType>
  getProjects: () => ProjectSessionService | undefined
  getExecutors: () => ExecutorsService
  getSettings: () => SettingsRegistryService
  nativeSettings: SceneExecutionSettings
  getToken: () => string | undefined
}) {
  const capability = defineExecutorCapability({
    id: 'kcl.vertical',
    matches: ({ languageId }) => languageId === 'kcl',
    revision: computed(() => [
      sources.revision.value,
      nativeSettings.executeRevision.value,
      nativeSettings.streamedRevision.value,
      previewCache.value,
    ]),
    execute(contents: string, context: ExecutorRunContext) {
      const projects = getProjects()
      const session = projects?.currentSession.peek()
      const tree = session?.project.peek().contents
      const entries = projects?.listFiles() ?? []
      const signal = session
        ? AbortSignal.any([context.signal, session.signal])
        : context.signal
      const read =
        tree && session
          ? assemblyFileReader(
              getFiles(),
              tree.path,
              entries,
              signal,
              async (path) => {
                if (session.project.peek().contents !== tree)
                  return Promise.reject(new Error('Project changed'))
                return session.files.readBytes(fsZds.relative(tree.path, path))
              }
            )
          : undefined
      return loadVertical({
        cache: previewCache.peek(),
        signal,
        drafts: sources.capture({
          document: { src: context.src || undefined, contents },
          unnamedPath: 'main.kcl',
          signal,
          openOnly: true,
        }),
        read,
        previews:
          tree && read
            ? readPreviewIndex(tree.path, entries, (relative) =>
                read(fsZds.join(tree.path, relative))
              )
            : Promise.resolve(new Map()),
        wasmPromise: getWasm(),
        nativeSettings,
        getSettings,
        getToken,
      })
    },
  })
  const automatic = () =>
    getAutomaticallyRenderEnabledFromSettings(getSettings().current.value, {
      reactive: true,
    })
  const bindVertical = executionContext(capability, getExecutors)
  const view = defineEditorArea((host) => {
    const context = bindVertical(host)
    if (isErr(context)) return context
    host.onDispose(
      attachRender(
        host.editor,
        () => context.executor.run(capability),
        capability.id
      )
    )
    return {
      ...context,
      state: signal<VerticalState>({ zoom: 1, autoFit: true, all: false }),
      scroll: createRef<{ left: number; top: number }>(),
    }
  })({
    id: capability.id,
    label: 'Assembly Explorer',
    icon: 'patternLinear3d',
    independentSurface: true,
    matches: capability.matches,
    Component: ({ context, active }) =>
      createElement(VerticalView, {
        active,
        automatic,
        executor: context.executor,
        result: context.result,
        state: context.state,
        scroll: context.scroll,
        capability,
      }),
  })
  return { capability, view }
}
