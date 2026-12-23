import { KCLError } from '@src/lang/errors'
import { isArray } from '@src/lib/utils'

export function staleExecutionError() {
  return new DOMException('A newer KCL execution was requested', 'AbortError')
}

/** An execution can fail in WASM or while draining pending WebSocket commands. */
export function isExecutionInterruption(failure: unknown): boolean {
  if (failure instanceof KCLError)
    return failure.kind === 'execution_interrupted'
  if (failure instanceof DOMException) return failure.name === 'AbortError'
  if (!isArray(failure) || !failure.length) return false
  return failure.every(
    (response) =>
      typeof response === 'object' &&
      response !== null &&
      'errors' in response &&
      isArray(response.errors) &&
      response.errors.length > 0 &&
      response.errors.every(
        (error) =>
          typeof error === 'object' &&
          error !== null &&
          'error_code' in error &&
          error.error_code === 'connection_problem'
      )
  )
}
