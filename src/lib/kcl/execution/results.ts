import { liveFields } from '@src/lib/kcl/modeling/inputs'
import type { ParseResult } from '@src/lang/wasm'
import { buildArtifactIndex } from '@src/lib/artifactIndex'
import type { Diagnostic } from '@codemirror/lint'
import type { KCLError } from '@src/lang/errors'
import { getOperationsForCurrentFile } from '@src/lang/wasm'
import { signal, computed, type ReadonlySignal } from '@preact/signals-core'
import type { Node } from '@rust/kcl-lib/bindings/Node'
import { type Program, type ExecState } from '@src/lang/wasm'
import type { KclSettingsAnnotation } from '@src/lib/settings/settingsTypes'

type Results = {
  version: ReadonlySignal<ParseResult['kclVersion']>
  parseDiagnostics: ReadonlySignal<Diagnostic[]>
  failed: ReadonlySignal<boolean>
  events: EventTarget
  logs: ReadonlySignal<string[]>
  executing: ReadonlySignal<boolean>
  state: ReadonlySignal<ExecState>
  fileSettings: ReadonlySignal<KclSettingsAnnotation>
  executedSource: ReadonlySignal<string>
}
/** Derived data for the current source. The executor owns publication and execution lifetime. */
export function readModelingResults(
  path: string,
  codeSignal: ReadonlySignal<string>,
  runtime: Results,
  astSignal: ReadonlySignal<Node<Program>>
) {
  const { state } = runtime
  const sketchDiagnostics = signal<Diagnostic[]>([])
  const diagnosticsSignal = computed(() =>
    runtime.parseDiagnostics.value.length
      ? runtime.parseDiagnostics.value
      : sketchDiagnostics.value
  )
  const errorsSignal = signal<KCLError[]>([])
  const variablesSignal = computed(() => state.value.variables)
  const artifactIndex = computed(() =>
    buildArtifactIndex(state.value.artifactGraph)
  )

  return {
    hasEditsSinceLastExecutionSignal: computed(
      () => codeSignal.value !== runtime.executedSource.value
    ),
    diagnosticsSignal,
    errorsSignal,
    variablesSignal,
    get errors() {
      return errorsSignal.value
    },
    get diagnostics() {
      return diagnosticsSignal.value
    },
    setSketchSolveDiagnostics(value: Diagnostic[]) {
      sketchDiagnostics.value = value
    },
    hasErrors: () => runtime.failed.value || errorsSignal.value.length > 0,
    hasParseErrors: () =>
      diagnosticsSignal.value.some((d) => d.severity === 'error'),
    get artifactIndex() {
      return artifactIndex.value
    },
    get operationsByModule() {
      return state.value.operations
    },
    get isExecuting() {
      return runtime.executing.value
    },
    logsSignal: runtime.logs,
    isExecutingSignal: runtime.executing,
    engineSceneGenerationSignal: computed(
      () => state.value.engineSceneGeneration
    ),
    kclProgramVersionSignal: runtime.version,
    get currentFileName() {
      return path.split(/[\\/]/).at(-1) ?? path
    },

    path,
    astSignal,
    codeSignal,
    get code() {
      return codeSignal.value
    },
    execStateSignal: state,
    executionEvents: runtime.events,
    get fileSettings() {
      return runtime.fileSettings.value
    },
    get execState() {
      return state.value
    },
    get variables() {
      return state.value.variables
    },
    get artifactGraph() {
      return state.value.artifactGraph
    },
    get operations() {
      return getOperationsForCurrentFile({
        operationsByModule: state.value.operations,
        filenames: state.value.filenames,
        currentPath: path,
      })
    },
    get ast() {
      return astSignal.value
    },
    get lastSuccessfulCode() {
      return runtime.executedSource.value
    },
  }
}

export type ModelingResults = ReturnType<typeof readModelingResults>
export type ExecuteCode = (
  code?: string,
  options?: { frameScene?: () => Promise<void> }
) => Promise<void>

export const commandResults = liveFields(
  'path',
  'currentFileName',
  'hasErrors',
  'ast',
  'artifactGraph',
  'fileSettings',
  'variables',
  'kclProgramVersionSignal',
  'hasEditsSinceLastExecutionSignal',
  'isExecutingSignal'
)
