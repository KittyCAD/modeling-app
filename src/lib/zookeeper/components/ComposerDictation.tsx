import { useSignals } from '@preact/signals-react/runtime'
import { useEffect, useRef, useState } from 'react'
import { drawWaveform } from '@src/lib/composer/drawWaveform'
import {
  dictationFor,
  discardDictation,
  startDictation,
} from '@src/lib/composer/dictationSession'
import type { ReactNode } from 'react'
import { useApp } from '@src/lib/boot'
export {
  discardDictation,
  finishDictation,
  isDictating,
} from '@src/lib/composer/dictationSession'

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
  const session = dictationFor(identity)
  const onDevice =
    useApp().settings?.current?.value.composer?.onDeviceDictation.currentSignal
      .value ?? false
  const phase = session?.phase ?? 'idle'
  const supported =
    !!navigator.mediaDevices?.getUserMedia && !!window.AudioContext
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
              startDictation({
                owner: identity,
                onTranscript,
                onError: setProblem,
                onDevice,
              })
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
          problem || phase === 'starting' || phase === 'loading'
            ? 'col-span-full text-xs text-2'
            : 'sr-only'
        }
      >
        {problem ||
          (phase === 'loading'
            ? 'Loading English dictation…'
            : phase === 'starting'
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
