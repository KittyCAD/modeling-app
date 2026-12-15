import {
  ClientCommandError,
  type ClientCommand,
} from '@src/lib/zookeeper/clientCommands'

/** Native operations can block synchronously. Terminating the worker bounds even a stalled kernel call. */
export function previewCommand(configuration: () => object): ClientCommand {
  let busy = false
  return {
    definition: {
      id: 'kcl.execute',
      title: 'Test KCL locally with OpenCascade',
      description:
        'Run a complete, self-contained KCL program in an isolated OpenCascade preview before editing. Returns diagnostics, visible body, face and edge counts, and summed solid volume in mm³ when available. No imports, project writes or Zoo modeling connection. Revise the source and call again to check fixes.',
      input_schema: {
        type: 'object',
        properties: { source: { type: 'string', maxLength: 49152 } },
        required: ['source'],
        additionalProperties: false,
      },
    },
    async execute(args, signal) {
      const { source } = args
      if (
        Object.keys(args).length !== 1 ||
        typeof source !== 'string' ||
        !source.trim() ||
        new TextEncoder().encode(source).length > 49152
      )
        return Promise.reject(
          new ClientCommandError(
            'Supply only source, a complete KCL program up to 48 KiB.'
          )
        )
      if (busy)
        return Promise.reject(
          new ClientCommandError('A preview is already running.')
        )
      signal.throwIfAborted()
      const worker = new Worker(
        new URL('./preview.worker.ts', import.meta.url),
        { type: 'module' }
      )
      busy = true
      const deadline = new AbortController()
      const stop = AbortSignal.any([signal, deadline.signal])
      // A cold worker may need to download both WASM binaries before it can run KCL.
      const expire = () => deadline.abort()
      let timer = setTimeout(expire, 90_000)
      try {
        return await new Promise((resolve, reject) => {
          stop.addEventListener(
            'abort',
            () =>
              reject(
                new ClientCommandError(
                  'OpenCascade preview cancelled or timed out.'
                )
              ),
            { once: true }
          )
          worker.onmessage = (event) => {
            if (event.data.ready) {
              clearTimeout(timer)
              timer = setTimeout(expire, 30_000)
            } else resolve(event.data)
          }
          worker.onerror = () =>
            reject(new ClientCommandError('OpenCascade preview worker failed.'))
          worker.postMessage({
            source,
            configuration: JSON.stringify(configuration()),
          })
        })
      } finally {
        clearTimeout(timer)
        worker.terminate()
        busy = false
      }
    },
  }
}
