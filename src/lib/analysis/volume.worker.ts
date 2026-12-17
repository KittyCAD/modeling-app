import { readVolume } from '@src/lib/analysis/volume'

self.onmessage = ({ data }: MessageEvent<Uint8Array>) => {
  try {
    const volume = readVolume(data)
    if (volume instanceof Error) {
      self.postMessage(null)
      return
    }
    const transfer = [
      volume.points,
      volume.motion,
      volume.cells,
      volume.boundary,
      volume.fields.displacement,
      volume.fields.von_mises,
    ].map((a) => a.buffer)
    self.postMessage(volume, { transfer })
  } catch {
    self.postMessage(null)
  }
}
