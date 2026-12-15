import type { OpenCascadeInstance } from 'replicad-opencascadejs'
import { computed } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { createElement, lazy, Suspense } from 'react'
import { contribute, factory } from 'plankton'
import { editorViewsFacet } from '@src/lib/editors/registry/contract'
import { defineEditorView } from '@src/lib/editors/views'
import { executionContext } from '@src/lib/executors/context'
import {
  defineExecutorCapability,
  executorCapabilityFacet,
  observations as executorInputs,
} from '@src/lib/executors/registry/contract'
import { kclExecutionSettingsFactory } from '@src/lib/kcl/scene/executionSettingsRegistry'
import projectSources from '@src/lib/projectSession/registry/sources'
import { observations as wasmInputs } from '@src/registry/contracts/wasm'
import { kclEnginesFacet } from '@src/lib/kcl/registry/engines'
import { renderCommands } from '@src/lib/kcl/registry/renderCommands'
import { observations as settingsInput } from '@src/registry/contracts/settings'
import { getAutomaticallyRenderEnabledFromSettings } from '@src/lib/automaticRendering'
import { isErr } from '@src/lib/trap'

const SolidViewport = lazy(async () => ({
  default: (await import('@src/lib/openCascade/SolidViewport')).SolidViewport,
}))

const extension = factory({
  dependencies: {
    executors: executorInputs,
    preferences: settingsInput,
    render: renderCommands,
    wasm: wasmInputs,
    settings: kclExecutionSettingsFactory,
    sources: projectSources,
  },
  create: ({ executors, wasm, settings, sources, preferences, render }) => {
    let kernel: Promise<OpenCascadeInstance> | undefined
    const capability = defineExecutorCapability({
      id: 'kcl.openCascade.volume',
      matches: '.kcl',
      revision: computed(() => [
        sources.revision.value,
        settings.executeRevision.value,
      ]),
      async execute(contents, { src, signal }) {
        const kcl = wasm.wasmPromiseFacet.value
        if (!kcl) return new Error('KCL runtime unavailable')
        const config = settings.configuration.peek()
        const snapshot = await sources.capture({
          document: { src, contents },
          unnamedPath: 'main.kcl',
          signal,
          include: (path) => path.toLowerCase().endsWith('.kcl'),
        })
        if (isErr(snapshot)) return snapshot
        signal.throwIfAborted()
        const [{ executeWithOpenCascade }, { loadOpenCascade }] =
          await Promise.all([
            import('@src/lib/openCascade/execute'),
            import('@src/lib/openCascade/load'),
          ])
        signal.throwIfAborted()
        kernel ??= loadOpenCascade().catch((error) => {
          kernel = undefined
          return Promise.reject(error)
        })
        return executeWithOpenCascade(
          snapshot,
          kcl,
          await kernel,
          config,
          signal
        )
      },
    })
    const bind = executionContext(
      capability,
      () => executors.executorsService.required(),
      () => {
        const current = preferences.settingsService.current.value?.current.value
        return (
          !!current &&
          getAutomaticallyRenderEnabledFromSettings(current, { reactive: true })
        )
      }
    )
    const view = defineEditorView((host) => {
      const context = bind(host)
      if (isErr(context)) return context
      host.onDispose(
        render.attach(host.editor, () => context.executor.run(capability))
      )
      return context
    })({
      id: 'kcl.modeling',
      label: 'Modeling',
      matches: ({ languageId }) => languageId === 'kcl',
      priority: 1000,
      Component: ({ context }) => {
        useSignals()
        const state = context.result.value
        return createElement(
          'div',
          {
            className:
              'relative min-h-0 min-w-0 h-full w-full flex-1 overflow-hidden bg-2',
          },
          state.data?.glb &&
            !state.error &&
            createElement(
              Suspense,
              { fallback: null },
              createElement(SolidViewport, {
                result: state.data,
                wasm: wasm.wasmPromiseFacet.value!,
                settings: preferences.settingsService.required(),
              })
            ),
          createElement(
            'p',
            {
              className:
                'pointer-events-none absolute bottom-3 left-3 rounded bg-2 px-2 py-1 text-sm',
              role: 'status',
            },
            state.running
              ? 'Rendering geometry...'
              : (state.error?.message ??
                  (state.data
                    ? `${state.data.volume === undefined ? 'Sketch' : `Volume: ${Number(state.data.volume.toPrecision(8))} mm³`}${state.stale ? ' (out of date)' : ''}`
                    : 'Waiting for KCL'))
          )
        )
      },
    })
    return {
      items: [
        contribute(executorCapabilityFacet, () => capability),
        contribute(editorViewsFacet, () => view),
      ],
    }
  },
})
const engine = { id: 'opencascade', items: [extension] }
export default contribute(kclEnginesFacet, () => engine)
