import { parseCamToolpath } from '@src/lib/cam/parseToolpath'
import type { CamToolpathRequest, CamToolpathResult } from '@src/lib/cam/types'

self.onmessage = ({ data }: MessageEvent<CamToolpathRequest>) => {
  try {
    const positions = parseCamToolpath(
      new TextDecoder().decode(data.bytes),
      data.program
    )
    if (positions instanceof Error) {
      const result: CamToolpathResult = { error: positions.message }
      self.postMessage(result)
      return
    }
    const result: CamToolpathResult = { positions }
    self.postMessage(result, { transfer: [positions.buffer] })
  } catch (error) {
    const result: CamToolpathResult = {
      error:
        error instanceof Error
          ? error.message
          : 'Unable to parse the CAM program.',
    }
    self.postMessage(result)
  }
}
