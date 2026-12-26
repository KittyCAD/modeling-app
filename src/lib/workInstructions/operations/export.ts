import type { SolidModel } from '@src/lib/kcl/scene/solidMeshes'
import { gifWriter } from '@src/lib/workInstructions/gif'
import { duration, frames } from '@src/lib/workInstructions/operations/motion'
import {
  operationStage,
  type Setup,
  type View,
} from '@src/lib/workInstructions/operations/scene'
import { encoder } from '@src/lib/workInstructions/walkthrough/mp4'

export async function exportMotion(
  model: SolidModel,
  setup: Setup,
  view: View,
  dark: boolean,
  type: 'gif' | 'mp4',
  signal: AbortSignal,
  progress: (n: number) => void
) {
  const video = type === 'mp4'
  const scale = video ? 2 : 1
  const count = frames * scale
  const width = 848 * scale,
    height = 476 * scale
  const output = document.createElement('canvas')
  output.width = width
  output.height = height
  const ctx = output.getContext('2d', {
    alpha: false,
    willReadFrequently: !video,
  })
  if (!ctx) {
    return new Error('Could not create an export canvas.')
  }
  const mp4 = video ? await encoder(width, height, count / duration) : undefined
  if (mp4 instanceof Error) {
    return mp4
  }
  let stage: ReturnType<typeof operationStage> | undefined
  try {
    if (signal.aborted) {
      return
    }
    const gif = video ? undefined : gifWriter(width, height, false)
    const canvas = document.createElement('canvas')
    stage = operationStage(canvas, model)
    stage.size(width, height)
    for (let i = 0; i < count; i++) {
      if (signal.aborted) {
        return
      }
      stage.render(setup, (i * duration) / count, view, dark)
      ctx.drawImage(canvas, 0, 0)
      if (mp4 && !(await mp4.add(output, i))) {
        return new Error('Video encoding stopped. Try Export GIF.')
      }
      if (gif && !gif.add(ctx.getImageData(0, 0, width, height), 8)) {
        return new Error('Could not save the GIF frame.')
      }
      if (i % 3 === 0) {
        progress(Math.floor((100 * (i + 1)) / count))
        await new Promise<void>((resolve) => setTimeout(resolve, 0))
      }
    }
    if (!signal.aborted) {
      return mp4 ? await mp4.finish(count) : gif?.finish()
    }
  } finally {
    stage?.dispose()
    mp4?.close()
  }
}
