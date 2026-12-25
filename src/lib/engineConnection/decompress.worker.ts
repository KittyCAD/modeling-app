import { decompress, init } from '@paddor/zrip/decode'

const ready = init()

self.onmessage = async (event: MessageEvent<ArrayBuffer>) => {
  try {
    await ready
    const data = decompress(new Uint8Array(event.data)).buffer as ArrayBuffer
    self.postMessage({ data }, { transfer: [data] })
  } catch (error) {
    self.postMessage({
      error: error instanceof Error ? error.message : String(error),
    })
  }
}
