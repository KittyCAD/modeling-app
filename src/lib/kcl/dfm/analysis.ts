import {
  analyzeChannel,
  cancelChannel,
  type Pattern,
  type Response,
} from '@src/lib/kcl/dfm/protocol'
import { reportRejection } from '@src/lib/trap'

export type Analyze = (
  bytes: Uint8Array,
  index: number,
  pattern: Pattern,
  signal: AbortSignal
) => Promise<Response>
export function createAnalysisClient() {
  const lifetime = new AbortController()
  const analyze: Analyze = async (bytes, index, pattern, request) => {
    const ipc = window.electron?.pluginIpc
    if (!ipc) return { ok: false, error: 'DfM requires Zoo Desktop' }
    const id = crypto.randomUUID()
    const signal = AbortSignal.any([lifetime.signal, request])
    signal.throwIfAborted()
    const cancel = () => {
      ipc.invoke(cancelChannel, id).catch(reportRejection)
    }
    signal.addEventListener('abort', cancel, { once: true })
    try {
      return await ipc.invoke<Response>(analyzeChannel, {
        id,
        bytes,
        index,
        pattern,
      })
    } finally {
      signal.removeEventListener('abort', cancel)
    }
  }
  return { analyze, dispose: () => lifetime.abort() }
}
