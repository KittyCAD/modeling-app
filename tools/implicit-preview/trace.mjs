// Pair the viewport's user timing marks with Chrome compositor screenshots
// and frame feedback. Missing feedback must not become a GPU timing sample.
export async function startTrace(page) {
  const cdp = await page.context().newCDPSession(page)
  const events = []
  cdp.on('Tracing.dataCollected', ({ value }) => {
    for (const e of value) {
      if (
        e.name === 'Screenshot' ||
        e.name === 'AnimationFrame::Presentation' ||
        e.name === 'DrawFrame' ||
        e.name.startsWith('preview-')
      ) {
        events.push(e)
      }
    }
  })
  await cdp.send('Tracing.start', {
    categories:
      'blink.user_timing,devtools.timeline,disabled-by-default-devtools.timeline.frame,disabled-by-default-devtools.screenshot',
    transferMode: 'ReportEvents',
  })
  return async (revision, expected) => {
    const finished = new Promise((resolve) =>
      cdp.once('Tracing.tracingComplete', resolve)
    )
    await cdp.send('Tracing.end')
    await finished
    await cdp.detach()
    const find = (kind) =>
      events.find((e) => e.name === `preview-${kind}-${revision}`)
    const start = find('edit'),
      submit = find('submit')
    if (!start || !submit) {
      throw Error('Missing timing marks')
    }
    const done = find('done')
    const elapsed = (event) => (event.ts - start.ts) / 1000
    const traceTiming = {
      traceSubmitMs: elapsed(submit),
      traceCallbackMs: done ? elapsed(done) : null,
    }
    const frames = []
    for (const e of events.filter((e) => e.name === 'Screenshot')) {
      const seq = e.args.frame_sequence
      const draw = events.find(
        (d) =>
          d.name === 'DrawFrame' &&
          d.pid === start.pid &&
          d.args.frameSeqId === seq &&
          d.ts >= submit.ts
      )
      if (!draw) {
        continue
      }
      const shown = events.find(
        (a) =>
          a.name === 'AnimationFrame::Presentation' &&
          a.pid === start.pid &&
          a.ts >= draw.ts &&
          a.args.begin_frame_id?.sequence_number === seq
      )
      if (shown) {
        frames.push({
          seq,
          ms: elapsed(shown),
          drawMs: elapsed(draw),
          jpeg: e.args.snapshot,
        })
      }
    }
    frames.sort((a, b) => a.ms - b.ms)
    for (const [index, f] of frames.entries()) {
      // Check the changed bore in the trace itself. The full-resolution
      // screenshot is tested separately against all expected centres.
      const valid = await page.evaluate(
        async ({ jpeg, expected }) => {
          const bitmap = await createImageBitmap(
            new Blob([Uint8Array.fromBase64(jpeg)], { type: 'image/jpeg' })
          )
          const { width, height } = bitmap
          const ctx = new OffscreenCanvas(width, height).getContext('2d')
          ctx.drawImage(bitmap, 0, 0)
          bitmap.close()
          const data = ctx.getImageData(0, 0, width, height).data
          const [count, index, radius] = expected
          const scale = height / 86
          for (let i = 0; i < 100; i++) {
            const x = width / 2 + (-36 + 8 * (i % 10)) * scale,
              y = height / 2 - (-22.5 + 5 * Math.floor(i / 10)) * scale
            const center = data[4 * (Math.floor(y) * width + Math.floor(x))]
            if (center > 215 !== i < count) {
              return false
            }
            if ((i !== 0 && i !== 99 && i !== index) || i >= count) {
              continue
            }
            let area = 0
            for (let v = Math.floor(y - 2 * scale); v <= y + 2 * scale; v++) {
              for (let u = Math.floor(x - 2 * scale); u <= x + 2 * scale; u++) {
                if (data[4 * (v * width + u)] > 215) {
                  area++
                }
              }
            }
            if (
              area > Math.PI * (1.23 * scale) ** 2 !==
              (i === index && radius > 1.3)
            ) {
              return false
            }
          }
          return true
        },
        { jpeg: f.jpeg, expected }
      )
      if (valid) {
        return {
          ...traceTiming,
          traceDrawMs: f.drawMs,
          presentationMs: f.ms,
          frame: f.seq,
          rejectedEarlierCandidates: index,
          jpeg: f.jpeg,
        }
      }
    }
    return {
      ...traceTiming,
      presentationMs: null,
      matchedCandidates: frames.length,
    }
  }
}
