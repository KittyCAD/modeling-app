import { isExecutionInterruption } from '@src/lang/executionInterruption'
import { Text } from '@codemirror/state'
import type {
  FileDiagnostic,
  DiagnosticOrigin,
} from '@src/lib/editorProblems/registry/contract'
import type { SourceRange } from '@rust/kcl-lib/bindings/SourceRange'
import type { ModulePath } from '@rust/kcl-lib/bindings/ModulePath'
import fsZds from '@src/lib/fs-zds'
import {
  compilationIssuesToDiagnostics,
  KCLError,
  sourceRangeToUtf16,
  KclParseFailure,
  kclErrorsToDiagnostics,
} from '@src/lang/errors'
import type { KclViewExecutionState } from '@src/lib/kcl/modeling/viewExecution'

/** A failed run can retain geometry and warnings from the last successful program. */
export function executionDiagnostics(
  output: KclViewExecutionState | undefined,
  code: string
): readonly FileDiagnostic[] {
  if (!output || output.running) return []
  const { error } = output
  if (isExecutionInterruption(error)) return []
  const sources = error ? output.failedSources : output.successfulSources
  const bytes = sources?.files.get(sources.src)
  if (!sources || !bytes || new TextDecoder().decode(bytes) !== code) return []
  if (error instanceof KclParseFailure) return error.diagnostics
  const imported = (
    range: SourceRange,
    module: ModulePath | undefined
  ): DiagnosticOrigin | undefined => {
    if (!range[2] || module?.type !== 'Local' || !module.value) return
    const path = fsZds.join(module.value)
    const bytes = sources.files.get(path)
    if (
      !bytes ||
      path === sources.src ||
      range[0] < 0 ||
      range[1] < range[0] ||
      range[1] > bytes.length
    )
      return
    const text = new TextDecoder().decode(bytes)
    const [start, end] = sourceRangeToUtf16(range, text)
    // CodeMirror counts a CRLF as one character.
    const offset = (index: number) =>
      text.slice(0, index).replaceAll('\r\n', '\n').length
    return {
      path,
      doc: Text.of(text.split(/\r\n?|\n/)),
      from: offset(start),
      to: offset(end),
    }
  }
  if (error instanceof KCLError) {
    const range =
      error.originRange ??
      error.kclBacktrace[0]?.sourceRange ??
      error.sourceRange
    const origin = imported(range, error.filenames[range[2]])
    const markers = kclErrorsToDiagnostics([error], code)
    if (!origin) return markers
    if (!markers.length)
      return [{ severity: 'error', message: error.msg, from: 0, to: 0, origin }]
    return markers.map((item) =>
      item.severity === 'error' ? { ...item, origin } : item
    )
  }
  if (error)
    return [{ from: 0, to: 0, message: error.message, severity: 'error' }]
  if (output.stale || !output.result) return []
  const { issues, filenames } = output.result
  const diagnostics: FileDiagnostic[] = compilationIssuesToDiagnostics(
    issues,
    code
  )
  for (const issue of issues) {
    const range = issue.sourceRange
    const origin = imported(range, filenames[range[2]])
    if (origin)
      diagnostics.push({
        origin,
        from: 0,
        to: 0,
        message: issue.message,
        severity: issue.severity === 'Warning' ? 'warning' : 'error',
      })
  }
  return diagnostics
}
