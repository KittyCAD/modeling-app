import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ComposerDictation } from '@src/lib/zookeeper/components/ComposerDictation'

function mockMicrophone() {
  const stopTrack = vi.fn()
  const track = { stop: stopTrack }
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

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('inserts only final speech and releases the microphone after finishing', async () => {
  const audio = mockMicrophone()
  try {
    const update = vi.fn()
    render(
      <ComposerDictation
        disabled={false}
        onTranscript={update}
        onActiveChange={() => {}}
      />
    )
    expect(audio.getUserMedia).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Start dictation' }))
    await screen.findByText('Listening for dictation')
    act(() =>
      audio.recognition.onresult?.({
        resultIndex: 0,
        results: [
          { isFinal: true, 0: { transcript: ' Make a bracket ' } },
          { isFinal: false, 0: { transcript: 'with' } },
        ],
      })
    )
    expect(update.mock.calls).toEqual([['Make a bracket']])
    fireEvent.click(screen.getByRole('button', { name: 'Stop dictation' }))
    expect(audio.recognition.stop).toHaveBeenCalledOnce()
    act(() => audio.recognition.onend?.())
    expect(audio.stopTrack).toHaveBeenCalledOnce()
    expect(audio.close).toHaveBeenCalledOnce()
  } finally {
    audio.restore()
  }
})

it('releases a microphone grant that arrives after the Composer has closed', async () => {
  const audio = mockMicrophone()
  try {
    let grant = () => {}
    audio.getUserMedia.mockReturnValue(
      new Promise((resolve) => {
        grant = () => resolve(audio.stream)
      })
    )
    const widget = render(
      <ComposerDictation
        disabled={false}
        onTranscript={() => {}}
        onActiveChange={() => {}}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Start dictation' }))
    widget.unmount()
    grant()
    await waitFor(() => expect(audio.stopTrack).toHaveBeenCalledOnce())
    expect(audio.recognition.start).not.toHaveBeenCalled()
  } finally {
    audio.restore()
  }
})
