import type { ProjectSourceSnapshot } from '@src/lib/projectSession/next/contract'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { parse, resultIsOk } from '@src/lang/wasm'
import { executeKclMock } from '@src/lib/kcl/execution/runtime'
import { isErr } from '@src/lib/trap'
import { isRecord } from '@src/lib/utils'

/**
 * @deprecated Replace this Drawings-only use of mock execution when KCL can
 * evaluate top-level `Sheet` values and their dependencies without running
 * unrelated declarations or opening an engine connection.
 */
const executeDrawingsMock = executeKclMock

/** Evaluate a captured document without opening an engine connection. Each request owns its native memory. */
export async function evaluateDrawings(
  snapshot: ProjectSourceSnapshot,
  wasm: ModuleType,
  signal: AbortSignal
) {
  const source = snapshot.files.get(snapshot.src)
  if (!source) return new Error('The drawing entrypoint is missing')
  if (signal.aborted) return new Error('Drawing execution was cancelled')
  const contents = new TextDecoder().decode(source)
  const parsed = parse(contents, wasm)
  if (isErr(parsed)) return parsed
  if (!resultIsOk(parsed))
    return new Error(
      parsed.errors.map(({ message }) => message).join('\n') ||
        'Unsupported KCL version for drawings'
    )
  try {
    const result = await executeDrawingsMock(parsed.program, snapshot, wasm, {
      settings: {},
    })
    return signal.aborted
      ? new Error('Drawing execution was cancelled')
      : result.variables
  } catch (cause) {
    if (isErr(cause)) return cause
    if (
      isRecord(cause) &&
      isRecord(cause.error) &&
      isRecord(cause.error.details) &&
      typeof cause.error.details.msg === 'string'
    )
      return new Error(cause.error.details.msg)
    return new Error('Unable to evaluate drawing sheets', { cause })
  }
}
