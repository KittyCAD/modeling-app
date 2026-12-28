import { changeDefaultUnits, changeExperimentalFeatures } from '@src/lang/wasm'
import {
  editorRefactorings,
  editorTools,
} from '@src/lib/editors/tools/registry/contract'
import type {
  EditorTool,
  Refactoring,
  ToolSnapshot,
} from '@src/lib/editors/tools/tools'
import { baseUnitsUnion, warningLevels } from '@src/lib/settings/settingsTypes'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { contribute } from 'plankton'

const tools: EditorTool[] = [
  {
    id: 'kcl.units',
    title: 'Set file units',
    area: 'kcl.modeling',
    refactoring: 'kcl.changeDefaultUnits',
    collect: (_, input) => input,
  },
  {
    id: 'kcl.experimentalFeatures',
    title: 'Set experimental features flag',
    area: 'kcl.modeling',
    refactoring: 'kcl.changeExperimentalFeatures',
    collect: (_, input) => input,
  },
]

export function fileTools(wasm: () => Promise<ModuleType>) {
  const refactorings: Refactoring[] = [
    {
      id: 'kcl.changeDefaultUnits',
      async plan({ source, signal }: ToolSnapshot, input) {
        const unit = baseUnitsUnion.find((value) => value === input)
        if (!unit) return new Error('Choose a file unit.')
        const instance = await wasm()
        signal.throwIfAborted()
        return changeDefaultUnits(source, unit, instance)
      },
    },
    {
      id: 'kcl.changeExperimentalFeatures',
      async plan({ source, signal }, input) {
        const level = warningLevels.find((value) => value.type === input)
        if (!level) return new Error('Choose an experimental features level.')
        const instance = await wasm()
        signal.throwIfAborted()
        return changeExperimentalFeatures(source, level, instance)
      },
    },
  ]
  return { tools, refactorings }
}

export function fileToolContributions(wasm: () => Promise<ModuleType>) {
  const catalog = fileTools(wasm)
  return [
    ...catalog.tools.map((tool) => contribute(editorTools, () => tool)),
    ...catalog.refactorings.map((item) =>
      contribute(editorRefactorings, () => item)
    ),
  ]
}
