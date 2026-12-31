import { useSignals } from '@preact/signals-react/runtime'
import { useEffect, useRef, useState } from 'react'
import { drawWaveform } from '@src/lib/composer/drawWaveform'
import {
  dictationFor,
  discardDictation,
  needsLocalSpeech,
  startDictation,
} from '@src/lib/composer/dictationSession'
import styles from './Composer.module.css'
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
  useSignals()
  const owner = useRef({}).current
  const session = dictationFor(owner)
  const phase = session?.phase ?? 'idle'
  const canvas = useRef<HTMLCanvasElement>(null)
  const transcript = useRef(onTranscript)
  useEffect(() => {
    transcript.current = onTranscript
  }, [onTranscript])

  const [problem, setProblem] = useState('')
  const [sessionLocal, setSessionLocal] = useState(false)
  const local = needsLocalSpeech() || (preference?.onDevice ?? sessionLocal)
  const supported =
    !!navigator.mediaDevices?.getUserMedia && !!window.AudioContext

  useEffect(() => () => discardDictation(owner), [owner])
  useEffect(() => {
    if (disabled) discardDictation(owner)
  }, [disabled, owner])
  useEffect(() => {
    if (session?.analyser && canvas.current)
      return drawWaveform(canvas.current, session.analyser)
  }, [session])
  useEffect(() => {
    onActiveChange(phase !== 'idle')
  }, [phase, onActiveChange])

  function start(onDevice = local) {
    setProblem('')
    startDictation({
      owner,
      onDevice,
      onTranscript(text, final) {
        if (final) transcript.current(text)
      },
      onError: setProblem,
      onLocalStart() {
        if (local) return
        if (preference) preference.rememberOnDevice()
        else setSessionLocal(true)
      },
    })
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
            if (session) void session.stop()
            else start()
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
            onClick={() => start(true)}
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
