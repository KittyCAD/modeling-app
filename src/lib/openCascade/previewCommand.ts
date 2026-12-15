import { isRecord, isArray } from '@src/lib/utils'
import {
  ClientCommandError,
  type ClientCommand,
} from '@src/lib/zookeeper/clientCommands'

function validView(view: unknown) {
  return (
    isRecord(view) &&
    typeof view.fit === 'boolean' &&
    [view.vantage, view.up, view.center].every(
      (v) => isArray(v) && v.length === 3 && v.every(Number.isFinite)
    )
  )
}
function validPath(name: string) {
  return (
    name.endsWith('.kcl') &&
    name
      .split(/[/]/)
      .every((p) => p && p !== '.' && p !== '..' && !/[\\:\0]/.test(p))
  )
}

/** Native operations can block synchronously. Terminating the worker bounds even a stalled kernel call. */
export function previewCommand(
  configuration: () => object,
  snapshot = false
): ClientCommand {
  let busy = false
  return {
    definition: {
      id: snapshot ? 'kcl.snapshot' : 'kcl.execute',
      title: snapshot
        ? 'Render KCL with OpenCascade'
        : 'Test KCL locally with OpenCascade',
      description: snapshot
        ? 'Render one to four KCL camera views locally. Returns a JPEG of the evaluated model.'
        : 'Run a complete, self-contained KCL program in an isolated OpenCascade preview before editing. Returns diagnostics, visible body, face and edge counts, and summed solid volume in mm³ when available. No filesystem access, project writes or Zoo modeling connection. Revise the source and call again to check fixes.',
      input_schema: {
        type: 'object',
        properties: {
          source: { type: 'string', maxLength: 49152 },
          entrypoint: { type: 'string' },
          imports: { type: 'object', additionalProperties: { type: 'string' } },
          ...(snapshot
            ? {
                views: {
                  type: 'array',
                  minItems: 1,
                  maxItems: 4,
                  items: {
                    type: 'object',
                    properties: {
                      fit: { type: 'boolean' },
                      ...Object.fromEntries(
                        ['vantage', 'center', 'up'].map((k) => [
                          k,
                          {
                            type: 'array',
                            items: { type: 'number' },
                            minItems: 3,
                            maxItems: 3,
                          },
                        ])
                      ),
                    },
                    required: ['fit', 'vantage', 'center', 'up'],
                    additionalProperties: false,
                  },
                },
              }
            : {}),
        },
        required: snapshot ? ['source', 'views'] : ['source'],
        additionalProperties: false,
      },
    },
    async execute(args, signal) {
      const { source, entrypoint, imports, views } = args
      if (
        Object.keys(args).some(
          (k) => !['source', 'entrypoint', 'imports', 'views'].includes(k)
        ) ||
        (snapshot
          ? !isArray(views) ||
            !views.length ||
            views.length > 4 ||
            !views.every(validView)
          : views !== undefined) ||
        (entrypoint !== undefined &&
          (typeof entrypoint !== 'string' || !validPath(entrypoint))) ||
        (imports !== undefined &&
          (!isRecord(imports) ||
            Object.entries(imports).some(
              ([name, text]) => !validPath(name) || typeof text !== 'string'
            ))) ||
        typeof source !== 'string' ||
        !source.trim() ||
        new TextEncoder().encode(JSON.stringify(args)).length > 65536 ||
        new TextEncoder().encode(source).length > 49152
      )
        return Promise.reject(
          new ClientCommandError(
            'Supply valid KCL source (up to 48 KiB), optional KCL imports and the requested camera views.'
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
            entrypoint,
            imports,
            views,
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
