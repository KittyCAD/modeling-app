import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ComposerDictation } from '@src/lib/composer/ComposerDictation'
import { Composer } from '@src/lib/composer/Composer'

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

it.each([true, false])(
  'keeps the Welcome draft when Stop receives a final result: %s',
  async (final) => {
    const audio = mockMicrophone()
    try {
      const onDraftChange = vi.fn()
      render(
        <Composer
          surface="inline"
          label="Composer"
          behaviors={[]}
          onDraftChange={onDraftChange}
        />
      )
      fireEvent.click(screen.getByRole('button', { name: 'Start dictation' }))
      await screen.findByText('Listening for dictation')
      const result = (text: string, isFinal = false) =>
        act(() =>
          audio.recognition.onresult?.({
            resultIndex: 0,
            results: [{ isFinal, 0: { transcript: text } }],
          })
        )
      result('a')
      result('a bracket')
      expect(onDraftChange).not.toHaveBeenCalled()
      fireEvent.click(screen.getByRole('button', { name: 'Stop dictation' }))
      if (final) result('a red bracket', true)
      act(() => audio.recognition.onend?.())
      expect(onDraftChange).toHaveBeenCalledOnce()
      expect(screen.getByLabelText('Composer')).toHaveTextContent(
        final ? 'a red bracket' : 'a bracket'
      )
      expect(audio.stopTrack).toHaveBeenCalledOnce()
    } finally {
      audio.restore()
    }
  }
)

it('explains when recognition ends without any text', async () => {
  const audio = mockMicrophone()
  try {
    render(
      <ComposerDictation
        disabled={false}
        onTranscript={vi.fn()}
        onActiveChange={() => {}}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Start dictation' }))
    await screen.findByText('Listening for dictation')
    fireEvent.click(screen.getByRole('button', { name: 'Stop dictation' }))
    act(() => audio.recognition.onend?.())
    expect(screen.getByRole('status')).toHaveTextContent('No speech detected')
  } finally {
    audio.restore()
  }
})

it('keeps the unfinished suffix once if the browser never ends recognition', async () => {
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
    fireEvent.click(screen.getByRole('button', { name: 'Start dictation' }))
    await screen.findByText('Listening for dictation')
    expect(audio.recognition.start).toHaveBeenCalledWith()
    expect(audio.recognition).toHaveProperty('interimResults', true)
    const first = { isFinal: true, 0: { transcript: 'Make' } }
    act(() =>
      audio.recognition.onresult?.({ resultIndex: 0, results: [first] })
    )
    act(() =>
      audio.recognition.onresult?.({
        resultIndex: 1,
        results: [first, { isFinal: false, 0: { transcript: 'a bracket' } }],
      })
    )
    vi.useFakeTimers()
    fireEvent.click(screen.getByRole('button', { name: 'Stop dictation' }))
    await act(() => vi.advanceTimersByTime(10000))
    expect(update.mock.calls).toEqual([['Make'], ['a bracket']])
    expect(audio.recognition.abort).toHaveBeenCalledOnce()
    expect(audio.stopTrack).toHaveBeenCalledOnce()
  } finally {
    vi.useRealTimers()
    audio.restore()
  }
})

it('remembers a successful on-device retry across Composer remounts', async () => {
  const audio = mockMicrophone()
  const update = vi.fn()
  const localSpeech = vi.fn(
    (
      _model: unknown,
      _context: unknown,
      _source: unknown,
      signal: AbortSignal,
      report: (text: string, final: boolean) => void,
      finish: () => void
    ) =>
      () => {
        expect(signal.aborted).toBe(false)
        report('a bracket', true)
        finish()
        expect(signal.aborted).toBe(true)
      }
  )
  const englishModel = vi.fn().mockResolvedValue({})
  vi.doMock('./localSpeech', () => ({ englishModel, localSpeech }))
  try {
    let onDevice = false
    const mount = () =>
      render(
        <ComposerDictation
          preference={{
            onDevice,
            rememberOnDevice: () => {
              onDevice = true
            },
          }}
          disabled={false}
          onTranscript={update}
          onActiveChange={() => {}}
        />
      )
    const first = mount()
    fireEvent.click(screen.getByRole('button', { name: 'Start dictation' }))
    await screen.findByText('Listening for dictation')
    act(() => audio.recognition.onerror?.({ error: 'no-speech' }))
    expect(englishModel).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /Retry on device/ }))
    await screen.findByText('Listening for dictation')
    expect(audio.recognition.start).toHaveBeenCalledOnce()
    expect(localSpeech).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole('button', { name: 'Stop dictation' }))
    expect(update.mock.calls).toEqual([['a bracket']])
    expect(audio.stopTrack).toHaveBeenCalledTimes(2)
    first.unmount()

    mount()
    expect(englishModel).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole('button', { name: 'Start dictation' }))
    await screen.findByText('Listening for dictation')
    expect(audio.recognition.start).toHaveBeenCalledOnce()
    expect(localSpeech).toHaveBeenCalledTimes(2)
    fireEvent.click(screen.getByRole('button', { name: 'Stop dictation' }))
  } finally {
    vi.doUnmock('./localSpeech')
    audio.restore()
  }
})
