import { readCsv } from '@src/lib/table/csv'

self.onmessage = async ({ data }: MessageEvent<string | Uint8Array>) => {
  try {
    if (typeof data === 'string') {
      self.postMessage(readCsv(data))
    } else {
      const { readWorkbook } = await import('@src/lib/table/xlsx')
      self.postMessage(await readWorkbook(data))
    }
  } catch (error) {
    if (error instanceof RangeError) {
      self.postMessage(new Error('This table is too large to preview.'))
      return
    }
    self.postMessage(
      new Error(
        typeof data === 'string'
          ? 'Unable to read this CSV. Check the quoting of fields.'
          : 'Unable to read this workbook. Open a valid, unencrypted XLSX file.'
      )
    )
  }
}
