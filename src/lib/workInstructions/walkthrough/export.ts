import { gifWriter } from '@src/lib/workInstructions/gif'
import type { Plan } from '@src/lib/workInstructions/sequence'
import { encoder } from '@src/lib/workInstructions/walkthrough/mp4'
import { look, makeStage } from '@src/lib/workInstructions/walkthrough/stage'
import { at, type Story } from '@src/lib/workInstructions/walkthrough/story'

function label(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  max: number
) {
  let value = text.replace(/\s+/g, ' ').trim()
  if (ctx.measureText(value).width > max) {
    while (value && ctx.measureText(`${value}…`).width > max) {
      value = value.slice(0, -1)
    }
    value += '…'
  }
  ctx.fillText(value, x, y)
}

function annotate(
  ctx: CanvasRenderingContext2D,
  s: Story,
  plan: Plan,
  t: number,
  dark: boolean
) {
  const { chapter, cue } = at(s, t)
  const step = chapter.kind === 'step' ? s.steps[cue.step].step : undefined
  const caption =
    step?.instruction ??
    (chapter.kind === 'cycle'
      ? 'Watch the handle, stem and ball turn together.'
      : chapter.kind === 'separate'
        ? 'Components shown along their assembly axes.'
        : `${s.parts.length} components · ${s.steps.length} steps`)
  const title =
    step?.title ??
    (chapter.kind === 'cycle'
      ? `Quarter turn · ${Math.round(cue.angle)}°`
      : chapter.title)
  const stage = step
    ? `Step ${cue.step + 1} of ${s.steps.length}`
    : chapter.kind === 'cycle'
      ? 'Motion check'
      : 'Work instructions'
  ctx.fillStyle = dark ? '#222222' : '#ffffff'
  ctx.fillRect(0, 762, 1600, 138)
  ctx.fillStyle = dark ? '#383b43' : '#dce3ee'
  ctx.fillRect(0, 762, 1600, 2)
  ctx.fillStyle = dark ? '#94b3ff' : '#205bce'
  ctx.font = '600 17px Inter, sans-serif'
  ctx.fillText(stage.toUpperCase(), 44, 802)
  ctx.fillStyle = dark ? '#f7f8fa' : '#162339'
  ctx.font = '600 32px Inter, sans-serif'
  label(ctx, title, 44, 844, 1120)
  ctx.font = '400 21px Inter, sans-serif'
  ctx.fillStyle = dark ? '#bdc3ce' : '#4f607a'
  label(ctx, caption, 44, 876, 1160)
  ctx.textAlign = 'right'
  ctx.font = '600 23px Inter, sans-serif'
  ctx.fillStyle = dark ? '#f5f7fa' : '#192940'
  label(ctx, plan.title, 1556, 826, 338)
  ctx.font = '400 18px Inter, sans-serif'
  ctx.fillStyle = dark ? '#bdc3ce' : '#4f607a'
  label(ctx, `Rev ${plan.revision}  ·  Zoo Design Studio`, 1556, 860, 338)
  ctx.textAlign = 'left'
  ctx.fillStyle = dark ? '#5989ff' : '#285feb'
  ctx.fillRect(0, 760, (1600 * t) / s.duration, 5)
}

// Export the same camera path and geometry as Play sequence. Render one
// deterministic frame at a time, including on machines slower than playback.
export async function exportWalkthrough(
  s: Story,
  plan: Plan,
  type: 'mp4' | 'gif',
  signal: AbortSignal,
  progress: (n: number) => void,
  dark: boolean
) {
  const video = type === 'mp4'
  if (s.duration > 180) {
    return new Error(
      'This sequence exceeds three minutes. Split the assembly into smaller plans to export.'
    )
  }
  const w = video ? 1600 : 864,
    h = video ? 900 : 486,
    fps = video ? 24 : 12.5
  const count = Math.round(s.duration * fps)
  const target = document.createElement('canvas')
  target.width = w
  target.height = h
  const output = target.getContext('2d', {
    alpha: false,
    willReadFrequently: !video,
  })
  if (!output) {
    return new Error('The export canvas is unavailable.')
  }
  const mp4 = video ? await encoder(w, h, fps) : undefined
  if (mp4 instanceof Error) {
    return mp4
  }
  const gif = video ? undefined : gifWriter(w, h, false)
  let stage: ReturnType<typeof makeStage> | undefined
  try {
    const model = { file: plan.title, parts: s.parts.map((p) => p.part) }
    const canvas = document.createElement('canvas')
    stage = makeStage(canvas, model)
    stage.size(w, Math.round((h * 762) / 900))
    output.scale(w / 1600, h / 900)
    for (let i = 0; i < count; i++) {
      if (signal.aborted) {
        return
      }
      const t = i / fps
      const { cue, orbit } = at(s, t)
      stage.render(s, cue, look, orbit, dark)
      output.drawImage(canvas, 0, 0, 1600, 762)
      annotate(output, s, plan, t, dark)
      if (mp4 && !(await mp4.add(target, i))) {
        return new Error('AVC encoder stopped. Try Export GIF.')
      }
      if (gif && !gif.add(output.getImageData(0, 0, w, h), 8)) {
        return new Error('GIF frame could not be saved.')
      }
      if (i % 3 === 0) {
        progress(Math.floor(((i + 1) * 100) / count))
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
