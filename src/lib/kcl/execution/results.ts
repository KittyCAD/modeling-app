import type { ParseResult } from '@src/lang/wasm'
import { buildArtifactIndex } from '@src/lib/artifactIndex'
import type { Diagnostic } from '@codemirror/lint'
import type { KCLError } from '@src/lang/errors'
import { getOperationsForCurrentFile } from '@src/lang/wasm'
import { signal, computed, type ReadonlySignal } from '@preact/signals-core'
import type { Node } from '@rust/kcl-lib/bindings/Node'
import { type Program, type ExecState } from '@src/lang/wasm'
import type { KclSettingsAnnotation } from '@src/lib/settings/settingsTypes'

/** Derive file-specific data from any evaluated model, including a private sketch. */
export function projectModel(path: string, state: ReadonlySignal<ExecState>) {
  return {
    variables: computed(() => state.value.variables),
    artifactIndex: computed(() =>
      buildArtifactIndex(state.value.artifactGraph)
    ),
    operations: computed(() =>
      getOperationsForCurrentFile({
        operationsByModule: state.value.operations,
        filenames: state.value.filenames,
        currentPath: path,
      })
    ),
  }
}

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
export function createModelingResults(
  path: string,
  codeSignal: ReadonlySignal<string>,
  runtime: Results,
  astSignal: ReadonlySignal<Node<Program>>
) {
  // Linked views switch runtimes when a sketch forks and rejoins. Keep the
  // signal identities handed to consumers stable across both transitions.
  const state = computed(() => runtime.state.value)
  const sketchDiagnostics = signal<Diagnostic[]>([])
  const diagnosticsSignal = computed(() =>
    runtime.parseDiagnostics.value.length
      ? runtime.parseDiagnostics.value
      : sketchDiagnostics.value
  )
  const errorsSignal = signal<KCLError[]>([])
  const model = projectModel(path, state)

  const results = {
    hasEditsSinceLastExecutionSignal: computed(
      () => codeSignal.value !== runtime.executedSource.value
    ),
    diagnosticsSignal,
    variablesSignal: model.variables,
    get errors() {
      return errorsSignal.value
    },
    get diagnostics() {
      return diagnosticsSignal.value
    },
    hasErrors: () => runtime.failed.value || errorsSignal.value.length > 0,
    hasParseErrors: () =>
      diagnosticsSignal.value.some((d) => d.severity === 'error'),
    get artifactIndex() {
      return model.artifactIndex.value
    },
    get operationsByModule() {
      return state.value.operations
    },
    get isExecuting() {
      return runtime.executing.value
    },
    logsSignal: computed(() => runtime.logs.value),
    isExecutingSignal: computed(() => runtime.executing.value),
    engineSceneGenerationSignal: computed(
      () => state.value.engineSceneGeneration
    ),
    kclProgramVersionSignal: computed(() => runtime.version.value),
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
      return model.operations.value
    },
    get ast() {
      return astSignal.value
    },
    get lastSuccessfulCode() {
      return runtime.executedSource.value
    },
  }
  // Error publication belongs to execution and Sketch. Readers only need the outcome.
  return {
    results,
    reportErrors: (errors: KCLError[]) => {
      errorsSignal.value = errors
    },
    setSketchSolveDiagnostics: (diagnostics: Diagnostic[]) => {
      sketchDiagnostics.value = diagnostics
    },
  }
}

export type ModelingResults = ReturnType<
  typeof createModelingResults
>['results']
export type ExecuteCode = (
  code?: string,
  options?: { frameScene?: () => Promise<void> }
) => Promise<void>
