import { defineExecutorCapability } from '@src/lib/executors/registry/contract'
import { maxWorkbookBytes, type TableData } from '@src/lib/table/sheet'

export const xlsxMediaType =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

async function readTable(input: string | Uint8Array, signal: AbortSignal) {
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

export const xlsxPreview = defineExecutorCapability({
  id: 'table.xlsx',
  matches: ({ mediaType, representation }) =>
    mediaType === xlsxMediaType && representation === 'binary',
  revision: ({ editor }) => editor.binary?.value,
  execute: (_contents, { editor, signal }) => {
    const bytes = editor.binary?.peek()
    if (!bytes) return new Error('Open a workbook to preview it.')
    if (bytes.byteLength > maxWorkbookBytes)
      return new Error('This workbook is too large to preview.')
    return readTable(bytes, signal)
  },
})
