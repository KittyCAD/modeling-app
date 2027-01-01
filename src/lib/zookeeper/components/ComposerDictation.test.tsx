import { ComposerDictation as PaletteDictation } from '@src/lib/composer/ComposerDictation'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { signal } from '@preact/signals-core'
import { provide, Registry } from 'plankton'
import {
  authService,
  type AuthRegistryService,
} from '@src/lib/auth/registry/contract'
import {
  createLocalDraft,
  firstPromptKey,
} from '@src/lib/zookeeper/composerDrafts'
import { useComposerDraft } from '@src/lib/zookeeper/components/composerDraft'
import { composerDrafts } from '@src/lib/zookeeper/registry/drafts'
import { mockMicrophone } from '@src/lib/composer/mockMicrophone'
import {
  ComposerDictation,
  discardDictation,
  finishDictation,
} from '@src/lib/zookeeper/components/ComposerDictation'

let registry: Registry
vi.mock('@src/lib/boot', () => ({ useApp: () => ({ registry }) }))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('shows live and finalized speech and releases the microphone after finishing', async () => {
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
    expect(update.mock.calls).toEqual([
      ['Make a bracket', true],
      ['with', false],
    ])
    fireEvent.click(screen.getByRole('button', { name: 'Stop dictation' }))
    expect(audio.recognition.stop).toHaveBeenCalledOnce()
    act(() => audio.recognition.onend?.())
    expect(audio.stopTrack).toHaveBeenCalledOnce()
    expect(audio.close).toHaveBeenCalledOnce()
  } finally {
    audio.restore()
  }
})

it('cancels a pending send when the input ends before recognition finishes', async () => {
  const audio = mockMicrophone()
  const owner = {}
  const input = audio.stream.getAudioTracks()[0]
  try {
    render(
      <ComposerDictation
        owner={owner}
        disabled={false}
        onActiveChange={() => {}}
        onTranscript={() => {}}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Start dictation' }))
    await screen.findByText('Listening for dictation')
    let send: Promise<boolean> | undefined
    act(() => {
      send = finishDictation(owner)
      input.dispatchEvent(new Event('ended'))
    })
    expect(screen.getByRole('status')).toHaveTextContent(
      /microphone disconnected/i
    )
    await expect(send).resolves.toBe(false)
    expect(audio.recognition.abort).toHaveBeenCalledOnce()
    expect(audio.close).toHaveBeenCalledOnce()
    expect(
      screen.getByRole('button', { name: 'Start dictation' })
    ).toBeEnabled()
  } finally {
    discardDictation()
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

it('keeps listening across Workspace remounts and discards speech when leaving the conversation', async () => {
  const audio = mockMicrophone()
  const owner = {}
  const update = vi.fn()
  const composer = (
    <ComposerDictation
      persistent
      owner={owner}
      disabled={false}
      onTranscript={update}
      onActiveChange={() => {}}
    />
  )
  try {
    const first = render(composer)
    fireEvent.click(screen.getByRole('button', { name: 'Start dictation' }))
    await screen.findByText('Listening for dictation')
    first.unmount()
    expect(audio.stopTrack).not.toHaveBeenCalled()
    render(composer)
    expect(screen.getByRole('button', { name: 'Stop dictation' })).toBeVisible()
    expect(audio.getUserMedia).toHaveBeenCalledOnce()
    const lateResult = audio.recognition.onresult
    act(() => discardDictation())
    lateResult?.({
      resultIndex: 0,
      results: [{ isFinal: true, 0: { transcript: 'late words' } }],
    })
    expect(update).not.toHaveBeenCalled()
    expect(audio.stopTrack).toHaveBeenCalledOnce()
    expect(audio.recognition.abort).toHaveBeenCalledOnce()
  } finally {
    discardDictation()
    audio.restore()
  }
})

it('waits for the final transcript before allowing a send', async () => {
  const audio = mockMicrophone()
  const owner = {}
  const events: string[] = []
  try {
    render(
      <ComposerDictation
        owner={owner}
        disabled={false}
        onTranscript={(text) => events.push(text)}
        onActiveChange={() => {}}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Start dictation' }))
    await screen.findByText('Listening for dictation')
    let sent: Promise<void> | undefined
    act(() => {
      sent = finishDictation(owner)?.then((ok) => {
        if (ok) events.push('sent')
      })
    })
    await Promise.resolve()
    expect(events).toEqual([])
    act(() => {
      audio.recognition.onresult?.({
        resultIndex: 0,
        results: [{ isFinal: true, 0: { transcript: 'final words' } }],
      })
      audio.recognition.onend?.()
    })
    await sent
    expect(events).toEqual(['final words', 'sent'])
  } finally {
    discardDictation()
    audio.restore()
  }
})

it('applies interim speech revisions without losing selected or final text', async () => {
  const audio = mockMicrophone()
  const draft = createLocalDraft()
  draft.setText('Use 8 mm bolts')
  draft.startSpeech(4, 8)
  const speech = (transcript: string, isFinal = false) => ({
    isFinal,
    0: { transcript },
  })
  const result = (
    resultIndex: number,
    ...results: ReturnType<typeof speech>[]
  ) => act(() => audio.recognition.onresult?.({ resultIndex, results }))
  try {
    render(
      <ComposerDictation
        owner={draft}
        disabled={false}
        onActiveChange={() => {}}
        onTranscript={(text, final) => draft.insertSpeech(text, final)}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Start dictation' }))
    await screen.findByText('Listening for dictation')
    result(0, speech('120 mm'))
    expect(draft.text()).toBe('Use 120 mm bolts')
    result(0)
    expect(draft.text()).toBe('Use 8 mm bolts')
    const final = speech('10 mm', true)
    const first = speech('stainless')
    result(0, final, first, speech('steel'))
    expect(draft.text()).toBe('Use 10 mm stainless steel bolts')
    result(2, final, first)
    expect(draft.text()).toBe('Use 10 mm stainless bolts')
    let send: Promise<boolean> | undefined
    act(() => {
      send = finishDictation(draft)
    })
    result(1, final)
    act(() => audio.recognition.onend?.())
    await expect(send).resolves.toBe(true)
    expect(draft.text()).toBe('Use 10 mm bolts')
  } finally {
    discardDictation()
    audio.restore()
  }
})

it('releases the microphone when a signed-in draft leaves a mounted Home Area', async () => {
  const audio = mockMicrophone()
  const isLoggedIn = signal(true)
  registry = new Registry()
  await registry.configure([
    composerDrafts,
    provide(authService, {
      isLoggedIn,
      user: signal({ id: 'speaker' }),
    } as unknown as AuthRegistryService),
  ])
  function HomeInput() {
    const { draft } = useComposerDraft(firstPromptKey())
    return (
      <ComposerDictation
        persistent
        owner={draft}
        disabled={!isLoggedIn.value}
        onTranscript={(words, final) => draft.insertSpeech(words, final)}
        onActiveChange={() => {}}
      />
    )
  }
  const ui = render(<HomeInput />)
  try {
    fireEvent.click(screen.getByRole('button', { name: 'Start dictation' }))
    await screen.findByText('Listening for dictation')
    act(() => {
      isLoggedIn.value = false
    })
    expect(
      screen.getByRole('button', { name: 'Start dictation' })
    ).toBeDisabled()
    expect(audio.stopTrack).toHaveBeenCalledOnce()
    expect(audio.recognition.abort).toHaveBeenCalledOnce()
    expect(audio.close).toHaveBeenCalledOnce()
  } finally {
    ui.unmount()
    discardDictation()
    await registry.dispose()
    audio.restore()
  }
})

it('releases chat dictation when the palette takes the microphone and ignores late results', async () => {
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
        <PaletteDictation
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
