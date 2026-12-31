import { EditorView } from '@codemirror/view'
import { mockMicrophone } from '@src/lib/composer/mockMicrophone'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ComposerDictation } from '@src/lib/composer/ComposerDictation'
import { Composer } from '@src/lib/composer/Composer'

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

it('uses local recognition on Electron even when Chromium exposes a speech API', async () => {
  const audio = mockMicrophone()
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Electron/40')
  const localSpeech = vi.fn(() => () => {})
  vi.doMock('./localSpeech', () => ({
    englishModel: async () => ({}),
    localSpeech,
  }))
  try {
    const ui = render(
      <ComposerDictation
        disabled={false}
        onTranscript={vi.fn()}
        onActiveChange={() => {}}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Start dictation' }))
    await screen.findByText('Listening for dictation')
    expect(localSpeech).toHaveBeenCalledOnce()
    expect(audio.recognition.start).not.toHaveBeenCalled()
    ui.unmount()
    expect(audio.stopTrack).toHaveBeenCalledOnce()
  } finally {
    vi.doUnmock('./localSpeech')
    audio.restore()
  }
})

it('releases the first input when another Composer takes the microphone and ignores late results', async () => {
  const audio = mockMicrophone()
  const chat = vi.fn()
  const palette = vi.fn()
  try {
    render(
      <>
        <ComposerDictation
          disabled={false}
          onTranscript={chat}
          onActiveChange={() => {}}
        />
        <ComposerDictation
          disabled={false}
          onTranscript={palette}
          onActiveChange={() => {}}
        />
      </>
    )
    const [chatButton, paletteButton] = screen.getAllByRole('button', {
      name: 'Start dictation',
    })
    fireEvent.click(chatButton)
    await screen.findByText('Listening for dictation')
    const late = audio.recognition.onresult
    fireEvent.click(paletteButton)
    await screen.findByText('Listening for dictation')
    expect(chatButton).toHaveAttribute('aria-pressed', 'false')
    expect(audio.stopTrack).toHaveBeenCalledOnce()
    expect(audio.recognition.abort).toHaveBeenCalledOnce()
    const result = {
      resultIndex: 0,
      results: [{ isFinal: true, 0: { transcript: 'new prompt' } }],
    }
    act(() => {
      late?.(result)
      audio.recognition.onresult?.(result)
      audio.recognition.onend?.()
    })
    expect(chat).not.toHaveBeenCalled()
    expect(palette.mock.calls).toEqual([['new prompt']])
  } finally {
    audio.restore()
  }
})

it('releases the recognizer when its microphone disconnects', async () => {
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
    act(() => {
      audio.stream.getAudioTracks()[0].dispatchEvent(new Event('ended'))
    })
    expect(
      await screen.findByText(/microphone disconnected/i)
    ).toBeInTheDocument()
    expect(audio.recognition.abort).toHaveBeenCalledOnce()
  } finally {
    audio.restore()
  }
})

it('keeps selected text when speech is withdrawn and replaces it only once on final recognition', async () => {
  const audio = mockMicrophone()
  try {
    const changed = vi.fn()
    render(
      <Composer
        surface="conversation"
        label="Chat"
        behaviors={[]}
        initialText="Use 8 mm bolts"
        onDraftChange={changed}
      />
    )
    const editor = EditorView.findFromDOM(screen.getByLabelText('Chat'))!
    act(() => editor.dispatch({ selection: { anchor: 4, head: 8 } }))
    fireEvent.click(screen.getByRole('button', { name: 'Start dictation' }))
    await screen.findByText('Listening for dictation')
    const speech = (transcript: string, isFinal = false) => ({
      isFinal,
      0: { transcript },
    })
    const result = (
      resultIndex: number,
      ...results: ReturnType<typeof speech>[]
    ) => act(() => audio.recognition.onresult?.({ resultIndex, results }))
    result(0, speech('120 mm'))
    result(0)
    expect(editor.state.doc.toString()).toBe('Use 8 mm bolts')
    expect(
      editor.state.sliceDoc(
        editor.state.selection.main.from,
        editor.state.selection.main.to
      )
    ).toBe('8 mm')
    const final = speech('10 mm', true)
    result(0, final, speech('stainless'), speech('steel'))
    result(2, final, speech('stainless'))
    fireEvent.click(screen.getByRole('button', { name: 'Stop dictation' }))
    result(1, final)
    act(() => audio.recognition.onend?.())
    expect(changed.mock.calls).toEqual([['Use 10 mm bolts']])
  } finally {
    audio.restore()
  }
})
