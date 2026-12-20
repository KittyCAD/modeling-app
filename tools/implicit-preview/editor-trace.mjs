// Timed screenshots must belong to a drawn sequence with presentation
// feedback and pass geometry checks. A successful final export is separate.
export async function editorTrace(page, key) {
  const client = await page.context().newCDPSession(page)
  const events = []
  client.on('Tracing.dataCollected', ({ value }) => {
    for (const event of value) {
      if (
        ['Screenshot', 'AnimationFrame::Presentation', 'DrawFrame'].includes(
          event.name
        ) ||
        event.name.startsWith('editor-')
      ) {
        events.push(event)
      }
    }
  })
  await client.send('Tracing.start', {
    categories:
      'blink.user_timing,devtools.timeline,disabled-by-default-devtools.timeline.frame,disabled-by-default-devtools.screenshot',
    transferMode: 'ReportEvents',
  })
  return async () => {
    const complete = new Promise((resolve) =>
      client.once('Tracing.tracingComplete', resolve)
    )
    await client.send('Tracing.end')
    await complete
    await client.detach()
    const start = events.find((event) => event.name === `editor-edit-${key}`)
    const counts = {
      start: Boolean(start),
      screenshots: events.filter((event) => event.name === 'Screenshot').length,
      draws: events.filter((event) => event.name === 'DrawFrame').length,
      presentations: events.filter(
        (event) => event.name === 'AnimationFrame::Presentation'
      ).length,
      rendererMarkers: 0,
      screenshotDrawMatches: 0,
      rendererMarkerMatches: 0,
      completeMatches: 0,
    }
    if (!start) {
      return { counts, frames: [], screenshots: [] }
    }
    const markers = events
      .filter((event) => event.name.startsWith(`editor-frame-${key}-`))
      .sort((a, b) => a.ts - b.ts)
    counts.rendererMarkers = markers.length
    const frames = []
    const screenshots = []
    for (const image of events.filter((event) => event.name === 'Screenshot')) {
      const seq = image.args?.frame_sequence
      if (!image.args?.snapshot || image.ts < start.ts) {
        continue
      }
      screenshots.push({
        captureEventMs: (image.ts - start.ts) / 1000,
        seq,
        jpeg: image.args.snapshot,
      })
      if (seq === undefined) {
        continue
      }
      const draw = events.find(
        (event) =>
          event.name === 'DrawFrame' &&
          event.pid === start.pid &&
          event.args?.frameSeqId === seq &&
          event.ts >= start.ts
      )
      if (!draw) {
        continue
      }
      counts.screenshotDrawMatches++
      const marker = markers.findLast((event) => event.ts <= draw.ts)
      if (!marker) {
        continue
      }
      counts.rendererMarkerMatches++
      const presentation = events.find(
        (event) =>
          event.name === 'AnimationFrame::Presentation' &&
          event.pid === start.pid &&
          event.ts >= draw.ts &&
          event.args?.begin_frame_id?.sequence_number === seq
      )
      frames.push({
        mark: marker.name,
        seq,
        presentationMs: presentation
          ? (presentation.ts - start.ts) / 1000
          : null,
        drawMs: (draw.ts - start.ts) / 1000,
        jpeg: image.args.snapshot,
      })
    }
    counts.completeMatches = frames.filter(
      (frame) => frame.presentationMs !== null
    ).length
    return {
      counts,
      frames: frames.sort((a, b) => a.drawMs - b.drawMs),
      screenshots: screenshots.sort(
        (a, b) => a.captureEventMs - b.captureEventMs
      ),
    }
  }
}

export async function classifyImage({
  data,
  encoding,
  atlas,
  expected,
  minimumContrast = 25,
}) {
  const bitmap = await createImageBitmap(
    new Blob([Uint8Array.fromBase64(data)], { type: encoding })
  )
  const { width, height } = bitmap
  const ctx = new OffscreenCanvas(width, height).getContext('2d')
  ctx.drawImage(bitmap, 0, 0)
  bitmap.close()
  const pixels = ctx.getImageData(0, 0, width, height).data
  const light = ([x, y]) => {
    const i = 4 * (Math.floor(y * height) * width + Math.floor(x * width))
    return (pixels[i] + pixels[i + 1] + pixels[i + 2]) / 3
  }
  const outside = light(atlas.outside)
  const material = light(atlas.material)
  const threshold = (outside + material) / 2
  const mismatched = []
  const enlarged = []
  for (const [i, hole] of atlas.holes.entries()) {
    if (light(hole.center) > threshold !== i < expected.count) {
      mismatched.push(i)
    }
    if (
      (i === 0 || i === 99) &&
      hole.radius.filter((p) => light(p) > threshold).length >= 3
    ) {
      enlarged.push(i)
    }
  }
  const correct =
    outside - material > minimumContrast &&
    !mismatched.length &&
    enlarged.join() === expected.enlarged.join()
  return { correct, mismatched, enlarged, outside, material, width, height }
}
