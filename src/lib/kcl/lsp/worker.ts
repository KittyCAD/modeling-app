import type { Transport } from '@codemirror/lsp-client'
import type { KclRuntimeFlags } from '@rust/kcl-lib/bindings/KclRuntimeFlags'
import { wasmUrl } from '@src/lang/wasmUtils'
import {
  type FileReadOperations,
  serveFileReads,
} from '@src/lib/fileSystem/workerBridge'
import type { KclWorkerOptions } from '@src/lib/kcl/lsp/server.worker'
import KclLspWorker from '@src/lib/kcl/lsp/server.worker.ts?worker'
import { withAPIBaseURL } from '@src/lib/withBaseURL'

export function workerTransport(worker: Worker): Transport {
  const handlers = new Set<(message: string) => void>()
  worker.onmessage = ({ data }: MessageEvent<string>) => {
    for (const handle of handlers) handle(data)
  }
  return {
    send: (message) => worker.postMessage(message),
    subscribe: (handler) => handlers.add(handler),
    unsubscribe: (handler) => handlers.delete(handler),
  }
}

export function openKclLanguageWorker(
  token: string,
  kclRuntimeFlags: KclRuntimeFlags,
  files: FileReadOperations
) {
  const worker = new KclLspWorker({ name: 'kcl' })
  const channel = new MessageChannel()
  const stop = serveFileReads(channel.port1, {
    ...files,
    listFiles: async (path) =>
      ((await files.listFiles?.(path)) ?? []).filter((file) =>
        file.toLowerCase().endsWith('.kcl')
      ),
  })
  const init: KclWorkerOptions = {
    wasmUrl: wasmUrl(),
    token,
    apiBaseUrl: withAPIBaseURL(''),
    kclRuntimeFlags,
    fileReads: channel.port2,
  }
  worker.postMessage(init, [channel.port2])
  return {
    transport: workerTransport(worker),
    flags: kclRuntimeFlags,
    dispose() {
      stop()
      worker.terminate()
    },
  }
}
