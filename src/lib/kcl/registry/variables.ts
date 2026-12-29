import { computed } from '@preact/signals-core'
import { defineEditorArea } from '@src/lib/editors/areas'
import { defineExecutorCapability } from '@src/lib/executors/registry/contract'
import {
  bindKclReader,
  type KclReaderPolicy,
} from '@src/lib/kcl/execution/reader'
import type { SceneExecutionSettings } from '@src/lib/kcl/scene/executionSettings'
import { evaluateVariables } from '@src/lib/kcl/execution/runtime'
import {
  VariablesEditorView,
  type VariablesState,
} from '@src/lib/kcl/variables/VariablesEditorView'
import type { ResolvedTheme } from '@src/lib/theme'
import { isErr } from '@src/lib/trap'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { createElement } from 'react'

export function defineVariablesArea({
  policy,
  enabled,
  getWasm,
  nativeSettings,
  readTheme,
}: {
  policy: KclReaderPolicy
  enabled?: () => boolean
  getWasm: () => Promise<ModuleType> | undefined
  nativeSettings: SceneExecutionSettings
  readTheme: () => ResolvedTheme
}) {
  const { source } = policy
  const capability = defineExecutorCapability({
    id: 'kcl.variables',
    matches: source.matches,
    revision: computed(() => ({
      sources: source.revision?.value,
      settings: nativeSettings.executeRevision.value,
      wasm: getWasm(),
    })),
    async execute(_, { requireResult, signal }) {
      const wasm = getWasm()
      if (!wasm) return new Error('KCL runtime is unavailable')
      const configuration = nativeSettings.configuration.peek()
      const capture = await requireResult(source)
      if (isErr(capture)) return capture
      signal.throwIfAborted()
      return evaluateVariables(capture.sources, wasm, configuration, signal)
    },
  })
  const bind = bindKclReader(capability, policy)
  const area = defineEditorArea((host) => {
    const binding = bind(host)
    if (isErr(binding)) return binding
    return computed<VariablesState>(() => {
      const { data, error, running } = binding.result.value
      if (running) return { type: 'loading' }
      if (error) return { type: 'error', message: error.message }
      if (!data) return { type: 'loading' }
      return { type: 'ready', ...data }
    })
  })({
    id: capability.id,
    enabled,
    label: 'Variables',
    icon: 'make-variable',
    matches: capability.matches,
    priority: -110,
    Component: ({ context }) =>
      createElement(VariablesEditorView, { state: context, readTheme }),
  })
  return { capability, area }
}
