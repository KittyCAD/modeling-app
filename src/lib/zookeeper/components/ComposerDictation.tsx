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
  lang: string
  onresult: ((event: RecognizedSpeech) => void) | null
  onerror: ((event: { error: string }) => void) | null
  onend: (() => void) | null
  start(track: MediaStreamTrack): void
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

type Session = { stop(): void; dispose(): void }

export function ComposerDictation({
  beforeMicrophone,
  disabled,
  onTranscript,
  onActiveChange,
}: {
  beforeMicrophone?: ReactNode
  disabled: boolean
  onTranscript: (text: string) => void
  onActiveChange: (active: boolean) => void
}) {
  const session = useRef<Session>(undefined)
  const canvas = useRef<HTMLCanvasElement>(null)
  const transcript = useRef(onTranscript)
  useEffect(() => {
    transcript.current = onTranscript
  }, [onTranscript])
  const [phase, setPhase] = useState<
    'idle' | 'starting' | 'listening' | 'finishing'
  >('idle')
  const [problem, setProblem] = useState('')
  const supported =
    !!recognitionConstructor() &&
    !!navigator.mediaDevices &&
    !!window.AudioContext

  useEffect(() => () => session.current?.dispose(), [])
  useEffect(() => {
    if (!disabled || !session.current) return
    session.current.dispose()
    setPhase('idle')
  }, [disabled])
  useEffect(() => {
    onActiveChange(phase !== 'idle')
  }, [phase, onActiveChange])

  async function start() {
    const Recognizer = recognitionConstructor()
    if (!Recognizer || !supported || session.current) return

    setProblem('')
    setPhase('starting')
    let recognizer: Recognition
    let audio: AudioContext
    try {
      recognizer = new Recognizer()
      audio = new AudioContext()
    } catch {
      setPhase('idle')
      setProblem('Could not start dictation. Try again.')
      return
    }
    let stream: MediaStream | undefined
    let stopWaveform: (() => void) | undefined
    let started = false
    let finished = false
    let finishTimeout: ReturnType<typeof setTimeout> | undefined
    const release = () => {
      if (finished) return
      finished = true
      clearTimeout(finishTimeout)
      session.current = undefined
      recognizer.onresult = recognizer.onerror = recognizer.onend = null
      stopWaveform?.()
      stream?.getTracks().forEach((track) => track.stop())
      void audio.close().catch(() => {})
    }
    function end(message = '') {
      if (session.current !== current) return
      release()
      setPhase('idle')
      setProblem(message)
    }
    const current: Session = {
      stop() {
        if (!started) {
          end()
          return
        }
        setPhase('finishing')
        finishTimeout = setTimeout(() => {
          current.dispose()
          setPhase('idle')
        }, 4000)
        try {
          recognizer.stop()
        } catch {
          end('Could not finish dictation. Try again.')
        }
      },
      dispose() {
        release()
        if (started) recognizer.abort()
      },
    }
    session.current = current
    recognizer.lang = navigator.language
    recognizer.continuous = true
    recognizer.onresult = ({ resultIndex, results }) => {
      if (session.current !== current) return
      const words = []
      for (let index = resultIndex; index < results.length; index++) {
        if (results[index].isFinal)
          words.push(results[index][0].transcript.trim())
      }
      const text = words.filter(Boolean).join(' ')
      if (text) transcript.current(text)
    }
    recognizer.onend = () => end()
    recognizer.onerror = ({ error }) =>
      end(
        error === 'no-speech'
          ? 'No speech detected. Try again.'
          : error === 'not-allowed' || error === 'audio-capture'
            ? 'Allow microphone access to dictate.'
            : 'Speech recognition is unavailable. Try again or type your prompt.'
      )

    try {
      const captured = await navigator.mediaDevices.getUserMedia({
        audio: true,
      })
      if (session.current !== current) {
        captured.getTracks().forEach((track) => track.stop())
        return
      }
      stream = captured
      const track = stream.getAudioTracks()[0]
      if (!track || !canvas.current) {
        end('No microphone is available.')
        return
      }
      const analyser = audio.createAnalyser()
      audio.createMediaStreamSource(stream).connect(analyser)
      stopWaveform = drawWaveform(canvas.current, analyser)
      void audio.resume().catch(() => {})
      started = true
      recognizer.start(track)
      if (session.current === current) setPhase('listening')
    } catch (error) {
      end(
        error instanceof DOMException && error.name === 'NotAllowedError'
          ? 'Allow microphone access to dictate.'
          : 'Could not start dictation. Try again.'
      )
    }
  }

  const active = phase !== 'idle'
  return (
    <>
      <div className="flex min-w-0 grow items-center gap-1">
        <canvas
          ref={canvas}
          width={384}
          height={28}
          aria-hidden="true"
          className={`h-7 w-0 min-w-0 grow text-primary ${active ? '' : 'invisible'}`}
        />
        {beforeMicrophone}
        <button
          type="button"
          disabled={disabled || !supported || phase === 'finishing'}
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
            if (session.current) session.current.stop()
            else void start()
          }}
          className="m-0 flex h-7 w-7 shrink-0 items-center justify-center rounded border-0 bg-default p-0 disabled:opacity-60"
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
        className={problem ? 'col-span-full text-xs text-2' : 'sr-only'}
      >
        {problem ||
          (phase === 'listening'
            ? 'Listening for dictation'
            : phase === 'finishing'
              ? 'Finishing dictation'
              : '')}
      </span>
    </>
  )
}
