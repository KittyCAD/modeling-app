import type { KCLError } from '@src/lang/errors'
import type { ExecState } from '@src/lang/wasm'
import { EXECUTE_AST_INTERRUPT_ERROR_STRING } from '@src/lib/constants'
import { REJECTED_TOO_EARLY_WEBSOCKET_MESSAGE } from '@src/lib/engineConnection/utils'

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

export function isInterruptedKclExecution(error: KCLError): boolean {
  return (
    error.msg.includes(EXECUTE_AST_INTERRUPT_ERROR_STRING) ||
    error.msg.includes(
      'Failed to wait for promise from send modeling command'
    ) ||
    error.msg.includes(
      'no connection to send on connection manager called tearDown()'
    ) ||
    error.msg.includes(REJECTED_TOO_EARLY_WEBSOCKET_MESSAGE)
  )
}
