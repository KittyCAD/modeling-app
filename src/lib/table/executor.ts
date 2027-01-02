import { defineExecutorCapability } from '@src/lib/executors/registry/contract'
import type { TableData } from '@src/lib/table/sheet'

async function readTable(input: string, signal: AbortSignal) {
  const worker = new Worker(new URL('./table.worker.ts', import.meta.url), {
    type: 'module',
  })
  const result = Promise.withResolvers<TableData | Error>()
  const cancel = () => result.resolve(new Error('Table preview cancelled.'))
  try {
    worker.onmessage = ({ data }: MessageEvent<TableData | Error>) =>
      result.resolve(data)
    worker.onerror = () =>
      result.resolve(new Error('Unable to load the table preview.'))
    signal.addEventListener('abort', cancel, { once: true })
    worker.postMessage(input)
    return await result.promise
  } finally {
    signal.removeEventListener('abort', cancel)
    worker.terminate()
  }
}

export const csvPreview = defineExecutorCapability({
  id: 'table.csv',
  matches: ({ mediaType, representation }) =>
    mediaType === 'text/csv' && representation === 'text',
  execute: (contents, { signal }) => readTable(contents, signal),
})
