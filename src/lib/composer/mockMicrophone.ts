import { vi } from 'vitest'

export function mockMicrophone() {
  const stopTrack = vi.fn()
  const track = Object.assign(new EventTarget(), { stop: stopTrack })
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] }
  const getUserMedia = vi
    .fn<() => Promise<typeof stream>>()
    .mockResolvedValue(stream)
  const abort = vi.fn()
  const finish = vi.fn()
  const close = vi.fn(async () => {})
  const context = {
    close,
    resume: vi.fn(async () => {}),
    createAnalyser: () => ({ fftSize: 32 }),
    createMediaStreamSource: () => ({ connect: vi.fn() }),
  }
  const recognition = {
    start: vi.fn(),
    stop: finish,
    abort,
    onresult: null as
      | ((event: {
          resultIndex: number
          results: Array<{ isFinal: boolean; 0: { transcript: string } }>
        }) => void)
      | null,
    onerror: null as ((event: { error: string }) => void) | null,
    onend: null as (() => void) | null,
  }

  vi.stubGlobal('AudioContext', function () {
    return context
  })
  vi.stubGlobal('SpeechRecognition', function () {
    return recognition
  })
  const originalMediaDevices = Object.getOwnPropertyDescriptor(
    navigator,
    'mediaDevices'
  )
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia },
  })
  const restore = () => {
    if (originalMediaDevices)
      Object.defineProperty(navigator, 'mediaDevices', originalMediaDevices)
    else Reflect.deleteProperty(navigator, 'mediaDevices')
  }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  return { restore, getUserMedia, stream, recognition, stopTrack, close }
}
