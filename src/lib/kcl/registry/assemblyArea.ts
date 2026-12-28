import { computed, type ReadonlySignal, signal } from '@preact/signals-core'
import type { PreviewCache } from '@src/lib/kcl/previews/cache'
import { defineEditorArea } from '@src/lib/editors/areas'
import { executionContext } from '@src/lib/executors/context'
import {
  defineExecutorCapability,
  type ExecutorRunContext,
  type ExecutorsService,
} from '@src/lib/executors/registry/contract'
import { loadVertical } from '@src/lib/kcl/assemblyMap/loadVertical'
import type { KclSourceSnapshot } from '@src/lib/kcl/execution/sources'
import type { SceneExecutionSettings } from '@src/lib/kcl/scene/executionSettings'
import type { ProjectSessionService } from '@src/lib/projectSession/next/contract'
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
  captureSources,
  revision,
  getWasm,
  getExecutors,
  getProjects,
  getSettings,
  nativeSettings,
  getToken,
}: {
  previewCache: ReadonlySignal<PreviewCache | undefined>
  captureSources: (
    contents: string,
    context: ExecutorRunContext,
    paths?: ReadonlySet<string>
  ) => Promise<KclSourceSnapshot | Error>
  revision: ReadonlySignal<unknown>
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
      revision.value,
      nativeSettings.executeRevision.value,
      nativeSettings.streamedRevision.value,
      previewCache.value,
    ]),
    execute(contents: string, context: ExecutorRunContext) {
      const projects = getProjects()
      const session = projects?.currentSession.peek()
      return loadVertical({
        cache: previewCache.peek(),
        signal: context.signal,
        captureSources: (paths) => captureSources(contents, context, paths),
        previews:
          projects && session
            ? readPreviewIndex(
                session.project.peek().contents.path,
                projects.listFiles(),
                session.files.readBytes
              )
            : Promise.resolve(new Map()),
        wasmPromise: getWasm(),
        nativeSettings,
        getSettings,
        getToken,
      })
    },
  })
  const bindVertical = executionContext(capability, getExecutors)
  const view = defineEditorArea((host) => {
    const context = bindVertical(host)
    if (isErr(context)) return context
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
        executor: context.executor,
        result: context.result,
        state: context.state,
        scroll: context.scroll,
        capability,
      }),
  })
  return { capability, view }
}
