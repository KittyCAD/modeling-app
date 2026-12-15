import { computed } from '@preact/signals-core'
import { defineEditorView } from '@src/lib/editors/views'
import type { ExecutorsService } from '@src/lib/executors/registry/contract'
import type { KclExecutionCapability } from '@src/lib/kcl/execution/executor'
import { readKclVersion } from '@src/lib/kcl/execution/nativeInputs'
import { openKclGeometryExecution } from '@src/lib/kcl/scene/open'
import type { SceneExecutionSettings } from '@src/lib/kcl/scene/executionSettings'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { SettingsRegistryService } from '@src/registry/contracts/settings'
import type { Analyze } from '@src/lib/kcl/dfm/analysis'
import { createInspection } from '@src/lib/kcl/dfm/inspection'
import { DfmView } from '@src/lib/kcl/dfm/DfmView'

export interface KclInputs {
  capability: KclExecutionCapability
  getExecutors: () => ExecutorsService
  getSettings: () => SettingsRegistryService
  getToken: () => string | undefined
  getWasm: () => Promise<ModuleType>
  nativeSettings: SceneExecutionSettings
}

export function kclView(
  analyze: Analyze,
  inputs: KclInputs,
  zooActive: () => boolean
) {
  return defineEditorView(({ editor, onDispose }) => {
    const lease = inputs.getExecutors().acquireExecutor(editor)
    if (lease instanceof Error) return lease
    onDispose(lease.release)
    const { executor } = lease
    const { capability, nativeSettings } = inputs
    const source = executor.input(capability)
    const revision = computed(() => ({
      input: source.value,
      settings: nativeSettings.executeRevision.value,
    }))
    const inspector = createInspection(
      analyze,
      async (signal) => {
        const input = source.peek()
        if (!input) return new Error('KCL input is unavailable')
        // Capture privately so Analyze cannot supersede a sibling Modeling render.
        const snapshot = await capability.execute(input.contents, {
          executor,
          editor,
          src: input.src,
          signal,
        })
        if (snapshot instanceof Error) return snapshot
        signal.throwIfAborted()
        const wasm = inputs.getWasm()
        const version = await readKclVersion(input.contents, wasm)
        if (version instanceof Error) return version
        signal.throwIfAborted()
        let disconnected: Error | undefined
        const session = await openKclGeometryExecution({
          wasm,
          settings: inputs.getSettings(),
          nativeSettings,
          token: inputs.getToken(),
          size: { width: 256, height: 256 },
          signal,
          kclVersion: version,
          onDisconnect: (error) => {
            disconnected = error
          },
        })
        if (session instanceof Error) return session
        try {
          signal.throwIfAborted()
          await session.runtime.execute(snapshot.sources)
          signal.throwIfAborted()
          if (disconnected) return disconnected
          const files = await session.runtime.exportModel({
            type: 'rhino',
            units: 'mm',
            coords: {
              forward: { axis: 'y', direction: 'negative' },
              up: { axis: 'z', direction: 'positive' },
            },
          })
          if (!files || files.length !== 1 || !files[0].contents.length)
            return new Error('Expected one Rhino file from Zoo')
          return files[0].contents
        } finally {
          await session.dispose()
        }
      },
      () => revision.value,
      () =>
        inputs.getSettings().current.value.modeling.dfmAutoRender?.currentSignal
          .value === true && !!source.value
    )
    onDispose(inspector.dispose)
    return { inspector, action: 'Analyze' }
  })({
    id: 'kcl.dfm',
    label: 'DfM',
    requireMatch: true,
    matches: ({ languageId }) => languageId === 'kcl' && zooActive(),
    Component: DfmView,
  })
}
