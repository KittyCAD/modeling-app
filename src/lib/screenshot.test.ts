import { writeProjectThumbnailFile } from '@src/lib/desktop'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import {
  captureViewportScreenshot,
  createProjectThumbnail,
} from '@src/lib/screenshot'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

vi.mock('@src/lib/desktop', () => ({ writeProjectThumbnailFile: vi.fn() }))

const encodings: BlobCallback[] = []

function connectCanvas() {
  const canvas = document.createElement('canvas')
  canvas.width = 1280
  canvas.height = 720
  document.body.append(canvas)
  return canvas
}

async function flush() {
  for (let index = 0; index < 12; index++) await Promise.resolve()
}

function capture(
  source: HTMLCanvasElement | (() => Promise<string | null>) = connectCanvas(),
  isCurrent = () => true
) {
  return createProjectThumbnail({
    fileOperations: testFileOperations,
    projectDirectoryWithoutEndingSlash: '/project',
    source,
    isCurrent,
  })
}

beforeEach(() => {
  encodings.length = 0
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(
    (callback) => {
      encodings.push(callback)
    }
  )
  vi.mocked(writeProjectThumbnailFile).mockResolvedValue(undefined)
})

afterEach(() => {
  window.dispatchEvent(new Event('pagehide'))
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

test('out-of-order PNG encodings cannot overwrite the newest thumbnail', async () => {
  capture()
  capture()
  expect(encodings).toHaveLength(2)
  encodings[1](new Blob([new Uint8Array([2])]))
  await flush()
  expect(writeProjectThumbnailFile).toHaveBeenCalledExactlyOnceWith(
    testFileOperations,
    new Uint8Array([2]),
    '/project'
  )
  encodings[0](new Blob([new Uint8Array([1])]))
  await flush()
  expect(writeProjectThumbnailFile).toHaveBeenCalledTimes(1)
})

test('serializes already-started file writes so the latest bytes win', async () => {
  let release: (() => void) | undefined
  const pendingWrite = new Promise<void>((resolve) => {
    release = resolve
  })
  vi.mocked(writeProjectThumbnailFile).mockReturnValueOnce(pendingWrite)
  capture()
  encodings[0](new Blob([new Uint8Array([1])]))
  await flush()
  capture()
  encodings[1](new Blob([new Uint8Array([2])]))
  await flush()
  expect(writeProjectThumbnailFile).toHaveBeenCalledTimes(1)
  release?.()
  await flush()
  expect(writeProjectThumbnailFile).toHaveBeenLastCalledWith(
    testFileOperations,
    new Uint8Array([2]),
    '/project'
  )
  expect(writeProjectThumbnailFile).toHaveBeenCalledTimes(2)
})

test('centers the whole engine snapshot at the project thumbnail size', async () => {
  const close = vi.fn()
  const frame: ImageBitmap = { width: 400, height: 300, close }
  const decode = vi.fn(async (_png: Blob) => frame)
  vi.stubGlobal('createImageBitmap', decode)
  const context = document.createElement('canvas').getContext('2d')
  if (!context) throw new Error('The canvas fixture requires a 2D context')
  const drawImage = vi.spyOn(context, 'drawImage').mockImplementation(() => {})
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context)
  const encode = vi.spyOn(HTMLCanvasElement.prototype, 'toBlob')

  capture(async () => 'AQ==')
  await flush()

  expect(decode).toHaveBeenCalledOnce()
  expect(new Uint8Array(await decode.mock.calls[0][0].arrayBuffer())).toEqual(
    new Uint8Array([1])
  )
  expect(drawImage).toHaveBeenLastCalledWith(frame, 160, 0, 960, 720)
  expect(encode.mock.contexts[0]).toMatchObject({ width: 1280, height: 720 })
  expect(close).toHaveBeenCalledOnce()
  encodings[0](new Blob([new Uint8Array([2])]))
  await flush()
  expect(writeProjectThumbnailFile).toHaveBeenCalledExactlyOnceWith(
    testFileOperations,
    new Uint8Array([2]),
    '/project'
  )
})

test.each(['owner disposal', 'page exit'])(
  'discards a pending engine snapshot on %s',
  async (reason) => {
    const snapshot = Promise.withResolvers<string | null>()
    const decode = vi.fn()
    vi.stubGlobal('createImageBitmap', decode)
    const cancel = capture(() => snapshot.promise)
    if (reason === 'page exit') window.dispatchEvent(new Event('pagehide'))
    else cancel?.()

    snapshot.resolve('AQ==')
    await flush()
    expect(decode).not.toHaveBeenCalled()
    expect(writeProjectThumbnailFile).not.toHaveBeenCalled()
  }
)

test.each([false, true])(
  'captures a local canvas immediately and rejects an expired owner (session writer: %s)',
  async (sessionWriter) => {
    const canvas = connectCanvas()
    let current = true
    const writeThumbnail = sessionWriter ? vi.fn(async () => {}) : undefined
    const captureLocal = () =>
      createProjectThumbnail({
        fileOperations: testFileOperations,
        projectDirectoryWithoutEndingSlash: '/project',
        source: canvas,
        isCurrent: () => current,
        writeThumbnail,
      })
    captureLocal()
    expect(encodings).toHaveLength(1)
    current = false
    encodings[0](new Blob([new Uint8Array([1])]))
    await flush()
    expect(writeProjectThumbnailFile).not.toHaveBeenCalled()
    if (writeThumbnail) expect(writeThumbnail).not.toHaveBeenCalled()

    current = true
    captureLocal()
    encodings[1](new Blob([new Uint8Array([2])]))
    await flush()
    if (writeThumbnail) {
      expect(writeThumbnail).toHaveBeenCalledExactlyOnceWith(
        '/project',
        new Uint8Array([2])
      )
      expect(writeProjectThumbnailFile).not.toHaveBeenCalled()
    } else {
      expect(writeProjectThumbnailFile).toHaveBeenCalledExactlyOnceWith(
        testFileOperations,
        new Uint8Array([2]),
        '/project'
      )
    }
  }
)

test('skips a snapshot request when the entrypoint is already stale', () => {
  const snapshot = vi.fn(async () => null)
  capture(snapshot, () => false)
  expect(snapshot).not.toHaveBeenCalled()
})

test('releases a decoded snapshot when the entrypoint has changed', async () => {
  let current = true
  const bitmap = Promise.withResolvers<ImageBitmap>()
  const close = vi.fn()
  const decode = vi.fn(() => bitmap.promise)
  vi.stubGlobal('createImageBitmap', decode)
  capture(
    async () => 'AQ==',
    () => current
  )
  await flush()
  expect(decode).toHaveBeenCalledOnce()

  current = false
  bitmap.resolve({ width: 400, height: 300, close })
  await flush()
  expect(close).toHaveBeenCalledOnce()
  expect(encodings).toHaveLength(0)
  expect(writeProjectThumbnailFile).not.toHaveBeenCalled()
})

test.each(['streamed', 'local'] as const)(
  'captures only the supplied %s view, without finding a global scene',
  (presentation) => {
    const canvas = document.createElement('canvas')
    canvas.width = 40
    canvas.height = 30
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 40, 30)
    )
    const video = document.createElement('video')
    const context = canvas.getContext('2d')
    if (!context) throw new Error('The canvas fixture requires a 2D context')
    const drawImage = vi.spyOn(context, 'drawImage')
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context)
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(
      'data:image/png;base64,c2NlbmU='
    )
    const query = vi.spyOn(document, 'querySelector')
    const lookup = vi.spyOn(document, 'getElementById')
    const localRenderer = {
      readFrame: <T>(read: (frame: HTMLCanvasElement) => T) => read(canvas),
    }
    const source =
      presentation === 'local'
        ? {
            localRenderer,
          }
        : { canvas, video }
    expect(captureViewportScreenshot(source)).toBe(
      'data:image/png;base64,c2NlbmU='
    )
    expect(drawImage.mock.calls[0][0]).toBe(
      presentation === 'local' ? canvas : video
    )
    expect(query).not.toHaveBeenCalled()
    expect(lookup).not.toHaveBeenCalled()
  }
)

test('excludes the hidden row and column when cropping a viewport at 150% scale', () => {
  vi.stubGlobal('innerWidth', 141)
  vi.stubGlobal('innerHeight', 97)
  const canvas = document.createElement('canvas')
  canvas.width = 270
  canvas.height = 180
  vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(-11, -5, 180, 120)
  )
  const drawImage = vi.spyOn(CanvasRenderingContext2D.prototype, 'drawImage')

  captureViewportScreenshot({ canvas, video: document.createElement('video') })

  expect(drawImage).toHaveBeenLastCalledWith(
    expect.any(HTMLCanvasElement),
    17,
    8,
    211,
    145,
    0,
    0,
    211,
    145
  )
})
