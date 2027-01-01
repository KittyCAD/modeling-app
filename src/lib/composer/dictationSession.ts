import { signal } from '@preact/signals-core'
import { isDesktop } from '@src/lib/isDesktop'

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

// Electron exposes Chromium's speech API but cannot use its hosted recognizer.
export function needsLocalSpeech() {
  return isDesktop() || !recognitionConstructor()
}

/** A draft owns the microphone. Only its input can finish the recording,
 * even if a different input has mounted since permission was requested. */
type Phase = 'loading' | 'starting' | 'listening' | 'finishing'
type Session = {
  owner: object
  phase: Phase
  analyser?: AnalyserNode
  stop(): Promise<boolean>
  dispose(): void
}
const current = signal<Session | undefined>()
export function dictationFor(owner: object) {
  const session = current.value
  return session?.owner === owner ? session : undefined
}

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

export function startDictation({
  owner,
  onTranscript,
  onError,
  onDevice,
  onLocalStart,
}: {
  owner: object
  onTranscript: (text: string, final: boolean) => void
  onError: (message: string) => void
  onDevice: boolean
  onLocalStart?: () => void
}) {
  discardDictation()
  const abort = new AbortController()
  const done = Promise.withResolvers<boolean>()
  let audio: AudioContext | undefined
  let stream: MediaStream | undefined
  let stopRecognition: (() => void) | undefined
  let recognizer: Recognition | undefined
  let partial = ''
  let committed = false
  let timeout: ReturnType<typeof setTimeout> | undefined
  const session: Session = {
    owner,
    phase: 'starting',
    stop() {
      if (abort.signal.aborted || current.peek()?.phase === 'finishing')
        return done.promise
      if (!stopRecognition) {
        end()
        return done.promise
      }
      change('finishing')
      timeout = setTimeout(() => {
        finish()
        recognizer?.abort()
      }, 10000)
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
    if (message) onError(message)
    done.resolve(success && !message)
  }

  function finish() {
    if (abort.signal.aborted) return
    if (partial) onTranscript(partial, true)
    end(committed || partial ? '' : 'No speech detected. Try again.')
  }
  function update(text: string, final: boolean) {
    if (abort.signal.aborted) return
    partial = final ? '' : text
    if (!text && final) return
    if (final) committed = true
    onTranscript(text, final)
  }
  change('starting')
  async function listen() {
    audio = new AudioContext()
    const Recognizer = recognitionConstructor()
    const local = onDevice || needsLocalSpeech()
    async function prepareLocal() {
      change('loading')
      try {
        const { englishModel, localSpeech } = await import('./localSpeech')
        return { model: await englishModel(), localSpeech }
      } catch {
        end(
          'Could not load English dictation. Check your connection and try again.'
        )
      }
    }
    const decoder = local ? await prepareLocal() : undefined
    if (abort.signal.aborted) return
    if (decoder) change('starting')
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

    if (decoder) {
      stopRecognition = decoder.localSpeech(
        decoder.model,
        audio,
        source,
        abort.signal,
        update,
        (error) => (error ? end(error) : finish())
      )
      onLocalStart?.()
    } else if (Recognizer) {
      recognizer = new Recognizer()
      recognizer.lang = navigator.language
      recognizer.continuous = true
      recognizer.interimResults = true
      recognizer.onresult = ({ resultIndex, results }) => {
        if (abort.signal.aborted) return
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
        if (pending.length || resultIndex === results.length)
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

      const speech = recognizer
      stopRecognition = () => speech.stop()
      speech.start()
    } else {
      end('Speech recognition is unavailable.')
      return
    }
    if (!abort.signal.aborted) change('listening', analyser)
  }
  void listen().catch((error) =>
    end(
      error instanceof DOMException && error.name === 'NotAllowedError'
        ? 'Allow microphone access to dictate.'
        : 'Could not start dictation. Try again.'
    )
  )
}
