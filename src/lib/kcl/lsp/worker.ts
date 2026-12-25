import type { Transport } from '@codemirror/lsp-client'
import {
  serveFileReads,
  type FileReadOperations,
} from '@src/lib/fileSystem/workerBridge'
import { LspWorkerEventType } from '@kittycad/codemirror-lsp-client'
import type { KclRuntimeFlags } from '@rust/kcl-lib/bindings/KclRuntimeFlags'
import KclLspWorker from '@src/lang/lsp/worker.ts?worker'
import type { KclWorkerOptions } from '@src/lang/lsp/workerTypes'
import { LspWorker } from '@src/lang/lsp/workerTypes'
import { wasmUrl } from '@src/lang/wasmUtils'
import { withAPIBaseURL } from '@src/lib/withBaseURL'

/** The WASM worker exchanges one Content-Length-framed JSON message per event. */
export function workerTransport(worker: Worker): Transport {
  const handlers = new Set<(message: string) => void>()
  const encoder = new TextEncoder()
  const decoder = new TextDecoder()
  worker.onmessage = ({ data }: MessageEvent<Uint8Array>) => {
    const message = decoder
      .decode(data)
      .replace(/^Content-Length:\s*\d+\r\n\r\n/i, '')
    for (const handle of handlers) handle(message)
  }
  return {
    send(message) {
      const bytes = encoder.encode(message)
      const header = encoder.encode(
        `Content-Length: ${bytes.byteLength}\r\n\r\n`
      )
      const eventData = new Uint8Array(header.length + bytes.length)
      eventData.set(header)
      eventData.set(bytes, header.length)
      worker.postMessage({
        worker: LspWorker.Kcl,
        eventType: LspWorkerEventType.Call,
        eventData,
      })
    },
    subscribe: (handler) => handlers.add(handler),
    unsubscribe: (handler) => handlers.delete(handler),
  }
}

export function openKclLanguageWorker(
  token: string,
  kclRuntimeFlags: KclRuntimeFlags,
  files: FileReadOperations
) {
  const worker = new KclLspWorker({ name: LspWorker.Kcl })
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
  worker.postMessage(
    {
      worker: LspWorker.Kcl,
      eventType: LspWorkerEventType.Init,
      eventData: init,
    },
    [channel.port2]
  )
  return {
    transport: workerTransport(worker),
    flags: kclRuntimeFlags,
    dispose() {
      stop()
      worker.terminate()
    },
  }
}
