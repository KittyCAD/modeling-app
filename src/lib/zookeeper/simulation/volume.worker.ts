import { readVolume } from '@src/lib/zookeeper/simulation/volume'

self.onmessage = ({ data }: MessageEvent<Uint8Array>) => {
  try {
    const volume = readVolume(data)
    if (volume instanceof Error) {
      self.postMessage(null)
      return
    }
    const transfer = [
      volume.points,
      volume.cells,
      volume.boundary,
      ...Object.values(volume.fields).map((f) => f.values),
    ].map((a) => a.buffer)
    self.postMessage(volume, { transfer })
  } catch {
    self.postMessage(null)
  }
}
