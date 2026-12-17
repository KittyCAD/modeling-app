import type { KclRuntimeFlags } from '@rust/kcl-lib/bindings/KclRuntimeFlags'
import { createFileReadClient } from '@src/lib/fileSystem/workerBridge'
import { serverStreams } from '@src/lib/kcl/lsp/streams'
import { reportRejection } from '@src/lib/trap'
import { loadWasmModule } from '@src/lib/wasmRuntime'

export interface KclWorkerOptions {
  fileReads: MessagePort
  wasmUrl: string
  token: string
  apiBaseUrl: string
  kclRuntimeFlags: KclRuntimeFlags
}

const streams = serverStreams((message) => postMessage(message))

async function start(options: KclWorkerOptions) {
  const files = createFileReadClient(options.fileReads)
  const response = await fetch(options.wasmUrl)
  const wasm = await loadWasmModule({
    module_or_path: await response.arrayBuffer(),
  })
  // The server captures runtime flags when it constructs its executor.
  wasm.set_kcl_runtime_flags(JSON.stringify(options.kclRuntimeFlags))
  const config = new wasm.LspServerConfig(streams.input, streams.output, {
    readFile: files.readFile,
    exists: files.exists,
    // Rust's WASM FileManager deserializes a JSON array of paths and reads each one.
    getAllFiles: async (path: string) =>
      JSON.stringify(await files.listFiles(path)),
  })
  await wasm.lsp_run_kcl(config, options.token, options.apiBaseUrl)
}

onmessage = ({ data }: MessageEvent<KclWorkerOptions | string>) => {
  const pending = typeof data === 'string' ? streams.send(data) : start(data)
  void pending.catch(reportRejection)
}
