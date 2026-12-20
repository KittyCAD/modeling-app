// Browser-local diagnostics for opening an existing model. Trace payloads
// are reduced to event timings and screenshots of the localhost fixture.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { PNG } from 'pngjs'

const anchor = 'cold-open-document'

export async function traceColdOpen(page, diagnostics, sampleCpu) {
  await page.addInitScript(
    ({ anchor, diagnostics }) => {
      performance.mark(anchor)
      const events = []
      const add = (name, start, end, code) => {
        if (events.length < 1500) events.push({ name, start, end, code })
      }
      const markVisibility = () =>
        add(
          `${document.visibilityState}/${document.hasFocus()}`,
          performance.now()
        )
      window.addEventListener('focus', markVisibility)
      window.addEventListener('blur', markVisibility)
      document.addEventListener('visibilitychange', markVisibility)
      const observer = new PerformanceObserver((list) => {
        for (const { startTime, duration } of list.getEntries())
          add('longtask', startTime, startTime + duration)
      })
      observer.observe({ type: 'longtask', buffered: true })
      let heartbeat = performance.now()
      window.coldOpenHeartbeat = []
      setInterval(() => {
        const now = performance.now()
        window.coldOpenHeartbeat.push({ at: now, gap: now - heartbeat })
        heartbeat = now
      }, 200)
      window.coldOpenEvents = events
      if (!diagnostics) return
      function observe(type, method, asynchronous, restrictToGizmo = false) {
        const original = type?.prototype[method]
        if (!original) return
        let calls = 0
        type.prototype[method] = function (...args) {
          if (
            restrictToGizmo &&
            !this.canvas?.closest?.('[aria-label="View orientation gizmo"]')
          )
            return Reflect.apply(original, this, args)
          const start = performance.now()
          const result = Reflect.apply(original, this, args)
          const end = performance.now()
          const record = ++calls <= 15 || end - start >= 5
          if (record) {
            const code =
              method === 'getProgramParameter' ||
              method === 'getShaderParameter'
                ? args[1]
                : undefined
            add(`${type.name}.${method}`, start, end, code)
          }
          if (asynchronous) {
            result.then(
              () =>
                add(
                  `${type.name}.${method} completed`,
                  start,
                  performance.now()
                ),
              () =>
                add(`${type.name}.${method} rejected`, start, performance.now())
            )
          }
          return result
        }
      }
      observe(window.GPU, 'requestAdapter', true)
      observe(window.GPUAdapter, 'requestDevice', true)
      observe(window.GPUDevice, 'createRenderPipeline', false)
      observe(window.GPUDevice, 'createRenderPipelineAsync', true)
      observe(window.GPUQueue, 'submit', false)
      observe(window.CanvasRenderingContext2D, 'measureText', false)
      observe(window.CanvasRenderingContext2D, 'fillText', false)
      observe(window.CanvasRenderingContext2D, 'scale', false)
      for (const field of ['font', 'textAlign', 'textBaseline']) {
        const context = CanvasRenderingContext2D.prototype
        const descriptor = Object.getOwnPropertyDescriptor(context, field)
        if (!descriptor?.set || !descriptor.configurable) continue
        Object.defineProperty(context, field, {
          ...descriptor,
          set(value) {
            const start = performance.now()
            descriptor.set.call(this, value)
            if (performance.now() - start > 5)
              add(`Canvas2D.${field}`, start, performance.now())
          },
        })
      }
      observe(window.HTMLCanvasElement, 'toBlob', false)
      const paintCanvases = new WeakSet()
      const getContext = HTMLCanvasElement.prototype.getContext
      HTMLCanvasElement.prototype.getContext = function (...args) {
        if (args[0] !== '2d') return Reflect.apply(getContext, this, args)
        const start = performance.now()
        const result = Reflect.apply(getContext, this, args)
        if (result) paintCanvases.add(this)
        add('HTMLCanvasElement.getContext(2d)', start, performance.now())
        return result
      }
      for (const field of ['width', 'height']) {
        const descriptor = Object.getOwnPropertyDescriptor(
          HTMLCanvasElement.prototype,
          field
        )
        if (!descriptor?.set || !descriptor.configurable) continue
        Object.defineProperty(HTMLCanvasElement.prototype, field, {
          ...descriptor,
          set(value) {
            const start = performance.now()
            descriptor.set.call(this, value)
            if (paintCanvases.has(this))
              add(`Canvas2D.${field}`, start, performance.now())
          },
        })
      }
      for (const type of [
        window.WebGLRenderingContext,
        window.WebGL2RenderingContext,
      ]) {
        for (const method of [
          'compileShader',
          'linkProgram',
          'getProgramParameter',
          'getProgramInfoLog',
          'getShaderParameter',
          'getShaderInfoLog',
          'getActiveUniform',
          'getActiveAttrib',
          'checkFramebufferStatus',
          'drawElements',
          'drawArrays',
          'texImage2D',
          'finish',
          'flush',
        ])
          observe(type, method, false, true)
      }
    },
    { anchor, diagnostics }
  )
  const client = await page.context().newCDPSession(page)
  if (sampleCpu) {
    await client.send('Profiler.enable')
    await client.send('Profiler.setSamplingInterval', { interval: 1000 })
    await client.send('Profiler.start')
  }
  const photos = []
  client.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
    if (metadata.timestamp && photos.length < 1800)
      photos.push({ at: metadata.timestamp * 1000, snapshot: data })
    void client.send('Page.screencastFrameAck', { sessionId }).catch(() => {})
  })
  await client.send('Page.startScreencast', {
    format: 'jpeg',
    quality: 70,
    maxWidth: 650,
    maxHeight: 450,
    everyNthFrame: 1,
  })
  let heartbeat = performance.now()
  const nodeHeartbeat = []
  const timer = setInterval(() => {
    const now = performance.now()
    nodeHeartbeat.push({
      at: performance.timeOrigin + now,
      gap: now - heartbeat,
    })
    heartbeat = now
  }, 200)
  timer.unref()
  const retained = []
  client.on('Tracing.dataCollected', ({ value }) => {
    for (const { name, ts, dur, pid, tid, args } of value) {
      if (name === anchor || name.startsWith('implicit-field-submit-')) {
        retained.push({ name, ts, pid, tid })
      } else if (
        name === 'DrawFrame' ||
        name === 'AnimationFrame::Presentation' ||
        (dur >= 10000 &&
          [
            'RunTask',
            'FunctionCall',
            'FireAnimationFrame',
            'EvaluateScript',
            'Commit',
          ].includes(name))
      ) {
        const event = { name, ts, dur, pid, tid }
        if (name === 'FunctionCall' && args?.data) {
          const { functionName, lineNumber, columnNumber, url } = args.data
          event.callback = {
            functionName,
            lineNumber,
            columnNumber,
            path: safeLocalPath(url, page.url()),
          }
        }
        retained.push(event)
      }
    }
  })
  await client.send('Tracing.start', {
    categories:
      'blink.user_timing,devtools.timeline,toplevel,disabled-by-default-devtools.timeline.frame',
    transferMode: 'ReportEvents',
  })
  return async (output, finalScreenshot, opened) => {
    const endedAt = performance.timeOrigin + performance.now()
    clearInterval(timer)
    const deadline = (promise, label) => {
      let timeout
      return Promise.race([
        promise,
        new Promise((_, reject) => {
          timeout = setTimeout(
            () => reject(new Error(`Cold trace timeout: ${label}`)),
            20000
          )
        }),
      ]).finally(() => clearTimeout(timeout))
    }
    await deadline(client.send('Page.stopScreencast'), 'stop screencast')
    const profile = sampleCpu
      ? (await deadline(client.send('Profiler.stop'), 'stop CPU profile'))
          .profile
      : undefined
    const complete = new Promise((resolve) =>
      client.once('Tracing.tracingComplete', resolve)
    )
    let traceError
    try {
      await deadline(client.send('Tracing.end'), 'end trace')
      await deadline(complete, 'collect trace')
    } catch (error) {
      traceError = error.message
    }
    const pageData = await page.evaluate(() => ({
      timeOrigin: performance.timeOrigin,
      mark: performance.getEntriesByName('cold-open-document')[0]?.startTime,
      viewport: { width: innerWidth, height: innerHeight },
      events: window.coldOpenEvents,
      heartbeat: window.coldOpenHeartbeat,
      visibility: document.visibilityState,
      focused: document.hasFocus(),
    }))
    assert.equal(typeof pageData.mark, 'number')
    const images = photos
      .filter(({ at }) => at >= pageData.timeOrigin)
      .sort((a, b) => a.at - b.at)
    if (profile) {
      for (const { callFrame } of profile.nodes) {
        callFrame.url = safeLocalPath(callFrame.url, page.url())
      }
      await writeFile(
        `${output}/browser.cpuprofile`,
        JSON.stringify(profile) + '\n'
      )
    }
    assert.deepEqual(pageData.viewport, { width: 1300, height: 900 })
    const scores = scoreFilmstrip(finalScreenshot, images)
    const usable = opened && scores.witnessPoints >= 30
    const toPage = (at) => at - pageData.timeOrigin
    const first = usable
      ? scores.scores.findIndex((score) => score?.matches)
      : -1
    for (const [name, index] of [
      ['last-before-pixels', first - 1],
      ['first-model-pixels', first],
    ]) {
      if (index >= 0 && images[index]) {
        await writeFile(
          `${output}/${name}.jpg`,
          Buffer.from(images[index].snapshot, 'base64')
        )
      }
    }
    return {
      presentation: null,
      usable,
      endedAt,
      witnessPoints: scores.witnessPoints,
      firstModelPixels: first < 0 ? null : toPage(images[first].at),
      lastBeforePixels: first <= 0 ? null : toPage(images[first - 1].at),
      frameScores: images.map((event, i) => ({
        at: toPage(event.at),
        ...scores.scores[i],
      })),
      ...pageData,
      nodeHeartbeat,
      traceError,
      traceClockAnchorMicros:
        retained.findLast((event) => event.name === anchor)?.ts ?? null,
      traceEvents: normalizedTrace(retained, pageData.mark),
    }
  }
}

function safeLocalPath(raw, pageUrl) {
  try {
    const url = new URL(raw)
    return url.origin === new URL(pageUrl).origin ? url.pathname : ''
  } catch {
    return ''
  }
}

function normalizedTrace(events, pageMark) {
  const start = events.findLast((event) => event.name === anchor)
  return start
    ? events
        .filter(({ ts }) => ts >= start.ts)
        .map(({ ts, ...event }) => ({
          at: pageMark + (ts - start.ts) / 1000,
          ...event,
          mainThread: event.pid === start.pid && event.tid === start.tid,
        }))
    : []
}

function scoreFilmstrip(finalScreenshot, images) {
  const final = PNG.sync.read(finalScreenshot)
  const reference = pixelWitness(
    final.width,
    final.height,
    (i) =>
      (final.data[4 * i] + final.data[4 * i + 1] + final.data[4 * i + 2]) / 3
  )
  const material = reference.interior.flatMap((v, i) => (v >= 10 ? [i] : []))
  const scores = images.map(({ snapshot }) => {
    const { stdout, error, status } = spawnSync(
      process.env.EDITOR_DJPEG_BIN ?? 'djpeg',
      ['-pnm', '-grayscale'],
      { input: Buffer.from(snapshot, 'base64'), maxBuffer: 1024 * 1024 }
    )
    if (error) throw error
    if (status !== 0) return null
    const header = stdout
      .subarray(0, 64)
      .toString('ascii')
      .match(/^P5\s+(\d+)\s+(\d+)\s+255\n/)
    if (!header) return null
    const frame = pixelWitness(
      Number(header[1]),
      Number(header[2]),
      (i) => stdout[header[0].length + i]
    )
    const interior = material.filter((i) => frame.interior[i] >= 9).length
    const outside = frame.exterior.every(
      (v) => Math.abs(v - reference.background) < 12
    )
    return {
      interior,
      outside,
      matches: outside && interior >= material.length * 0.64,
    }
  })
  return { witnessPoints: material.length, scores }
}

function pixelWitness(width, height, gray) {
  // Sample the same normalized screen positions from the final PNG and
  // compositor JPEGs. The model and exterior points avoid the editor UI.
  const at = (x, y) =>
    gray(Math.floor((y * height) / 90) * width + Math.floor((x * width) / 130))
  const exterior = [
    [29, 25],
    [65, 24],
    [31, 67],
    [69, 67],
  ].map(([x, y]) => at(x, y))
  const background = exterior.reduce((sum, v) => sum + v, 0) / exterior.length
  const interior = []
  for (let y = 38; y <= 58; y += 2) {
    for (let x = 38; x <= 67; x += 2)
      interior.push(Math.abs(at(x, y) - background))
  }
  return { background, exterior, interior }
}
