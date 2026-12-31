import { readCsv } from '@src/lib/table/csv'

self.onmessage = ({ data }: MessageEvent<string>) => {
  try {
    self.postMessage(readCsv(data))
  } catch {
    self.postMessage(
      new Error('Unable to read this CSV. Check the quoting of fields.')
    )
  }
}
