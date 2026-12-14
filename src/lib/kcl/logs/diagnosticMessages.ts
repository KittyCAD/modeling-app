import type { KCLError } from '@src/lang/errors'
import type { ExecState } from '@src/lang/wasm'

/** KCL's execution message omits the technical error kind prefixed by Error.message. */
export function executionDiagnosticMessages(
  diagnostics: readonly (Pick<KCLError, 'msg'> | Pick<Error, 'message'>)[]
): string[] {
  return diagnostics.map((diagnostic) =>
    'msg' in diagnostic ? diagnostic.msg : diagnostic.message
  )
}

export function executionWarningMessages(
  issues: ExecState['issues']
): string[] {
  return executionDiagnosticMessages(
    issues.filter((issue) => issue.severity === 'Warning')
  )
}

export function executionResultMessages({
  logs,
  errors,
  execState,
  isInterrupted,
}: {
  logs: string[]
  errors: readonly KCLError[]
  execState: Pick<ExecState, 'issues'>
  isInterrupted: boolean
}): string[] {
  if (isInterrupted) return logs
  const diagnostics = errors.length
    ? executionDiagnosticMessages(errors)
    : executionWarningMessages(execState.issues)
  return [...logs, ...diagnostics]
}
