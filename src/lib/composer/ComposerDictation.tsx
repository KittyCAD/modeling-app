import { claimDictation } from '@src/lib/composer/dictationSession'
import styles from './Composer.module.css'
import { useEffect, useRef, useState } from 'react'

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

type Session = { stop(): void; dispose(): void }

export interface DictationPreference {
  onDevice: boolean
  rememberOnDevice: () => void
}

export function ComposerDictation({
  disabled,
  preference,
  onTranscript,
  onActiveChange,
}: {
  disabled: boolean
  preference?: DictationPreference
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
    'idle' | 'loading' | 'starting' | 'listening' | 'finishing'
  >('idle')
  const [problem, setProblem] = useState('')
  const [sessionLocal, setSessionLocal] = useState(false)
  const local =
    !recognitionConstructor() || (preference?.onDevice ?? sessionLocal)
  const supported = !!navigator.mediaDevices && !!window.AudioContext

  useEffect(() => () => session.current?.dispose(), [])
  useEffect(() => {
    if (!disabled || !session.current) return
    session.current.dispose()
    setPhase('idle')
  }, [disabled])
  useEffect(() => {
    onActiveChange(phase !== 'idle')
  }, [phase, onActiveChange])

  async function start(useLocal = local) {
    const Recognizer = recognitionConstructor()
    if (!supported || session.current) return

    setProblem('')
    setPhase('starting')
    const abort = new AbortController()
    let recognizer: Recognition | undefined
    let audio: AudioContext
    try {
      if (!useLocal && Recognizer) recognizer = new Recognizer()
      audio = new AudioContext()
    } catch {
      setPhase('idle')
      setProblem('Could not start dictation. Try again.')
      return
    }
    let stream: MediaStream | undefined
    let stopWaveform: (() => void) | undefined
    let stopRecognition: (() => void) | undefined
    let finished = false
    let partial = ''
    let committed = false
    let finishTimeout: ReturnType<typeof setTimeout> | undefined
    const relinquish = claimDictation(() => {
      current.dispose()
      setPhase('idle')
    })
    const release = () => {
      if (finished) return
      finished = true
      relinquish()
      clearTimeout(finishTimeout)
      session.current = undefined
      abort.abort()
      if (recognizer)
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
    function finish() {
      if (session.current !== current) return
      if (partial) transcript.current(partial)
      end(committed || partial ? '' : 'No speech detected. Try again.')
    }
    const current: Session = {
      stop() {
        if (!stopRecognition) {
          end()
          return
        }
        setPhase('finishing')
        finishTimeout = setTimeout(() => {
          finish()
          recognizer?.abort()
        }, 10000)
        try {
          stopRecognition()
        } catch {
          end('Could not finish dictation. Try again.')
        }
      },
      dispose() {
        release()
        if (stopRecognition) recognizer?.abort()
      },
    }
    session.current = current
    async function prepareLocal() {
      setPhase('loading')
      try {
        const { englishModel, localSpeech } = await import('./localSpeech')
        return { model: await englishModel(), localSpeech }
      } catch {
        end(
          'Could not load English dictation. Check your connection and try again.'
        )
      }
    }
    function update(text: string, final: boolean) {
      if (session.current !== current) return
      if (!final) {
        partial = text
        return
      }
      partial = ''
      if (text) {
        committed = true
        transcript.current(text)
      }
    }
    if (recognizer) {
      recognizer.lang = navigator.language
      recognizer.continuous = true
      recognizer.interimResults = true
      recognizer.onresult = ({ resultIndex, results }) => {
        if (session.current !== current) return
        // The browser can revise or remove interim words. Rebuild that suffix
        // on each event and insert it only if recognition ends before finalizing.
        const pending = []
        const finals = []
        for (let index = 0; index < results.length; index++) {
          const result = results[index]
          const text = result[0].transcript.trim()
          if (!text) continue
          if (!result.isFinal) pending.push(text)
          else if (index >= resultIndex) finals.push(text)
        }
        update(finals.join(' '), true)
        update(pending.join(' '), false)
      }
      recognizer.onend = finish
      recognizer.onerror = ({ error }) =>
        partial || committed
          ? finish()
          : end(
              error === 'no-speech'
                ? 'No speech detected. Try again.'
                : error === 'not-allowed' || error === 'audio-capture'
                  ? 'Allow microphone access to dictate.'
                  : 'Speech recognition is unavailable. Try again or type your prompt.'
            )
    }
    try {
      const decoder = useLocal ? await prepareLocal() : undefined
      if (session.current !== current) return
      setPhase('starting')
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
      const source = audio.createMediaStreamSource(stream)
      source.connect(analyser)
      stopWaveform = drawWaveform(canvas.current, analyser)
      void audio.resume().catch(() => {})
      if (decoder) {
        stopRecognition = decoder.localSpeech(
          decoder.model,
          audio,
          source,
          abort.signal,
          update,
          (error) => (error ? end(error) : finish())
        )
        if (!local) {
          if (preference) preference.rememberOnDevice()
          else setSessionLocal(true)
        }
      } else if (recognizer) {
        const speech = recognizer
        stopRecognition = () => speech.stop()
        speech.start()
      } else {
        end('Speech recognition is unavailable.')
        return
      }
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
      <div className="flex min-w-0 items-center gap-1">
        <canvas
          ref={canvas}
          width={384}
          height={28}
          aria-hidden="true"
          className={`h-7 w-20 min-w-0 text-primary ${active ? '' : 'hidden'}`}
        />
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
          className="m-0 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-0 bg-transparent hover:bg-3 p-0 disabled:opacity-60"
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
        role={problem || active ? 'status' : undefined}
        className={
          problem || phase === 'loading' ? styles.dictationNotice : 'sr-only'
        }
      >
        {problem ||
          (phase === 'loading'
            ? 'Loading English dictation…'
            : phase === 'listening'
              ? 'Listening for dictation'
              : phase === 'finishing'
                ? 'Finishing dictation'
                : '')}
        {problem && !local && (
          <button
            type="button"
            className="m-0 border-0 bg-transparent p-0 text-inherit underline"
            disabled={disabled}
            onClick={() => void start(true)}
          >
            Retry on device (English, 39 MB)
          </button>
        )}
        {problem && (
          <button
            type="button"
            aria-label="Dismiss dictation message"
            className="m-0 border-0 bg-transparent px-1 py-0 text-inherit"
            onClick={() => setProblem('')}
          >
            ×
          </button>
        )}
      </span>
    </>
  )
}
