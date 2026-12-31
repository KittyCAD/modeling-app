import { signal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { isDesktop } from '@src/lib/isDesktop'
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'

interface RecognizedSpeech {
  readonly resultIndex: number
  readonly results: ArrayLike<{
    readonly isFinal: boolean
    readonly 0: { readonly transcript: string }
  }>
}

interface Recognition {
  continuous: boolean
  interimResults: boolean
  lang: string
  onresult: ((event: RecognizedSpeech) => void) | null
  onerror: ((event: { error: string }) => void) | null
  onend: (() => void) | null
  start(): void
  stop(): void
  abort(): void
}

type RecognitionConstructor = new () => Recognition

function recognitionConstructor() {
  const browser: Window & {
    SpeechRecognition?: RecognitionConstructor
    webkitSpeechRecognition?: RecognitionConstructor
  } = window
  return browser.SpeechRecognition ?? browser.webkitSpeechRecognition
}

function drawWaveform(canvas: HTMLCanvasElement, analyser: AnalyserNode) {
  const context = canvas.getContext('2d')
  if (!context) return () => {}
  const samples = new Uint8Array(analyser.fftSize)
  let frame = 0
  const draw = () => {
    analyser.getByteTimeDomainData(samples)
    const { width, height } = canvas
    context.clearRect(0, 0, width, height)
    context.strokeStyle = getComputedStyle(canvas).color
    context.lineWidth = 2
    context.lineCap = 'round'
    context.beginPath()
    for (let bar = 0; bar < 64; bar++) {
      const begin = Math.floor((bar * samples.length) / 64)
      const end = Math.floor(((bar + 1) * samples.length) / 64)
      let peak = 0
      for (let sample = begin; sample < end; sample++) {
        peak = Math.max(peak, Math.abs(samples[sample] - 128))
      }
      const x = ((bar + 0.5) * width) / 64
      const amplitude = Math.min(height / 2 - 1, 1 + peak / 5)
      context.moveTo(x, height / 2 - amplitude)
      context.lineTo(x, height / 2 + amplitude)
    }
    context.stroke()
    frame = requestAnimationFrame(draw)
  }
  draw()
  return () => cancelAnimationFrame(frame)
}

type Phase = 'idle' | 'starting' | 'listening' | 'finishing'
type Session = {
  owner: object
  phase: Phase
  analyser?: AnalyserNode
  stop(): Promise<boolean>
  dispose(): void
}
const current = signal<Session | undefined>()
export function isDictating() {
  return !!current.peek()
}
export function discardDictation(owner?: object) {
  const session = current.peek()
  if (!owner || session?.owner === owner) session?.dispose()
}
export function finishDictation(owner: object) {
  const session = current.peek()
  if (session?.owner === owner) return session.stop()
}

function start(
  owner: object,
  update: (text: string, final: boolean) => void,
  problem: (text: string) => void
) {
  discardDictation()
  const abort = new AbortController()
  const done = Promise.withResolvers<boolean>()
  let audio: AudioContext | undefined
  let stream: MediaStream | undefined
  let stopRecognition: (() => void) | undefined
  let recognizer: Recognition | undefined
  let timeout: ReturnType<typeof setTimeout> | undefined
  const session: Session = {
    owner,
    phase: 'starting',
    stop() {
      if (current.peek()?.phase === 'finishing') return done.promise
      if (!stopRecognition) {
        end()
        return done.promise
      }
      change('finishing')
      timeout = setTimeout(
        () => end('Could not finish dictation. Check your draft.'),
        10000
      )
      try {
        stopRecognition()
      } catch {
        end('Could not finish dictation. Check your draft.')
      }
      return done.promise
    },
    dispose() {
      if (abort.signal.aborted) return
      end('', false)
      recognizer?.abort()
    },
  }
  function change(phase: Phase, analyser?: AnalyserNode) {
    current.value = { ...session, phase, analyser }
  }
  function end(message = '', success = true) {
    if (abort.signal.aborted) return
    abort.abort()
    clearTimeout(timeout)
    if (recognizer)
      recognizer.onresult = recognizer.onerror = recognizer.onend = null
    stream?.getTracks().forEach((track) => track.stop())
    void audio?.close().catch(() => {})
    current.value = undefined
    if (message) problem(message)
    done.resolve(success && !message)
  }
  change('starting')
  async function listen() {
    audio = new AudioContext()
    const captured = await navigator.mediaDevices.getUserMedia({ audio: true })
    if (abort.signal.aborted) {
      captured.getTracks().forEach((track) => track.stop())
      return
    }
    stream = captured
    const input = stream.getAudioTracks()[0]
    const disconnected = () => {
      end('Microphone disconnected. Check your draft and try again.')
      recognizer?.abort()
    }
    if (!input || input.readyState === 'ended') return disconnected()
    input.addEventListener('ended', disconnected, { signal: abort.signal })
    const analyser = audio.createAnalyser()
    const source = audio.createMediaStreamSource(stream)
    source.connect(analyser)
    void audio.resume().catch(() => {})
    if (isDesktop()) {
      const { localSpeech } = await import(
        '@src/lib/zookeeper/components/localSpeech'
      )
      if (abort.signal.aborted) return
      stopRecognition = await localSpeech(
        audio,
        source,
        abort.signal,
        update,
        end
      )
    } else {
      const Recognizer = recognitionConstructor()
      if (!Recognizer) {
        end('Speech recognition is unavailable.')
        return
      }
      const speech = new Recognizer()
      recognizer = speech
      speech.lang = navigator.language
      speech.continuous = true
      speech.interimResults = true
      speech.onresult = ({ resultIndex, results }) => {
        if (abort.signal.aborted) return
        const partial = []
        // Include any unchanged interim words when the result list shrinks.
        while (resultIndex && !results[resultIndex - 1].isFinal) resultIndex--
        for (let i = resultIndex; i < results.length; i++) {
          const text = results[i][0].transcript.trim()
          if (results[i].isFinal) update(text, true)
          else partial.push(text)
        }
        if (partial.length || resultIndex === results.length)
          update(partial.join(' '), false)
      }
      speech.onend = () => end()
      speech.onerror = ({ error }) =>
        end(
          error === 'not-allowed' || error === 'audio-capture'
            ? 'Allow microphone access to dictate.'
            : 'Speech recognition is unavailable. Try again or type your prompt.'
        )
      stopRecognition = () => speech.stop()
      speech.start()
    }
    if (!abort.signal.aborted) change('listening', analyser)
  }
  void listen().catch(() =>
    end('Could not start dictation. Check microphone access and try again.')
  )
}

export function ComposerDictation({
  idleContent,
  disabled,
  onTranscript,
  onActiveChange,
  owner,
  persistent = false,
  onStart,
}: {
  idleContent?: ReactNode
  disabled: boolean
  onTranscript: (text: string, final: boolean) => void
  onActiveChange: (active: boolean) => void
  owner?: object
  persistent?: boolean
  onStart?: () => void
}) {
  useSignals()
  const fallback = useRef({})
  const identity = owner ?? fallback.current
  const canvas = useRef<HTMLCanvasElement>(null)
  const [problem, setProblem] = useState('')
  const session = current.value?.owner === identity ? current.value : undefined
  const phase = session?.phase ?? 'idle'
  const supported =
    (isDesktop() || !!recognitionConstructor()) &&
    !!navigator.mediaDevices?.getUserMedia &&
    !!window.AudioContext
  useEffect(() => {
    if (session?.analyser && canvas.current)
      return drawWaveform(canvas.current, session.analyser)
  }, [session])
  useEffect(
    () => () => {
      if (!persistent) discardDictation(identity)
    },
    [identity, persistent]
  )
  useEffect(() => {
    onActiveChange(phase !== 'idle')
  }, [phase, onActiveChange])
  if (!supported)
    return (
      <div className="flex min-w-0 items-center justify-end gap-1">
        {idleContent}
      </div>
    )
  const active = phase !== 'idle'
  return (
    <>
      <div
        className={
          active
            ? 'flex w-24 min-w-0 items-center gap-1'
            : 'flex min-w-0 items-center'
        }
      >
        {!active && idleContent ? (
          idleContent
        ) : (
          <canvas
            ref={canvas}
            width={384}
            height={28}
            aria-hidden="true"
            className={`h-7 w-0 min-w-0 grow text-primary ${active ? '' : 'invisible'}`}
          />
        )}
        <button
          type="button"
          disabled={(!active && disabled) || phase === 'finishing'}
          aria-label={active ? 'Stop dictation' : 'Start dictation'}
          title={
            supported
              ? active
                ? 'Stop dictation'
                : 'Dictate'
              : 'Dictation is unavailable in this browser'
          }
          aria-pressed={active}
          onClick={() => {
            if (session) void session.stop()
            else {
              setProblem('')
              onStart?.()
              start(identity, onTranscript, setProblem)
            }
          }}
          className="m-0 flex h-7 w-7 shrink-0 items-center justify-center rounded-md border-0 bg-transparent p-0 text-2 enabled:hover:bg-3 enabled:hover:text-default focus-visible:outline-primary disabled:opacity-60"
        >
          <svg
            viewBox="0 0 20 20"
            width="17"
            height="17"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            aria-hidden="true"
          >
            {active ? (
              <rect x="5" y="5" width="10" height="10" rx="1" />
            ) : (
              <>
                <rect x="7.5" y="2" width="5" height="10" rx="2.5" />
                <path d="M5 9v1a5 5 0 0 0 10 0V9M10 15v3m-3 0h6" />
              </>
            )}
          </svg>
        </button>
      </div>
      <span
        role="status"
        className={
          problem || phase === 'starting'
            ? 'col-span-full text-xs text-2'
            : 'sr-only'
        }
      >
        {problem ||
          (phase === 'starting'
            ? 'Starting dictation…'
            : phase === 'listening'
              ? 'Listening for dictation'
              : phase === 'finishing'
                ? 'Finishing dictation'
                : '')}
      </span>
    </>
  )
}
