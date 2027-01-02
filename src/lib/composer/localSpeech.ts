import type { VoskClient } from '@lichess-org/vosk-browser'
import workerUrl from '@lichess-org/vosk-browser/dist/vosk.worker.js?url'
import wasmUrl from '@lichess-org/vosk-browser/dist/vosk.wasm?url'

const modelURL =
  'https://ccoreilly.github.io/vosk-browser/models/vosk-model-small-en-us-0.15.tar.gz'
let loading: Promise<VoskClient> | undefined

async function loadModel() {
  const { VoskClient } = await import('@lichess-org/vosk-browser')
  // Vosk uses this stable URL as its IndexedDB key for the extracted model.
  const client = new VoskClient({
    modelUrl: modelURL,
    workerUrl,
    wasmUrl: new URL(wasmUrl, document.baseURI).href,
    logLevel: -1,
  })
  return new Promise<VoskClient>((resolve, reject) => {
    const fail = () => {
      clearTimeout(timeout)
      client.terminate()
      reject(new Error('Could not load the English speech model.'))
    }
    const timeout = setTimeout(fail, 120000)
    client.addEventListener('error', fail, { once: true })
    client.addEventListener(
      'load',
      () => {
        clearTimeout(timeout)
        client.removeEventListener('error', fail)
        if (client.ready) resolve(client)
        else fail()
      },
      { once: true }
    )
  })
}

// Load once per page, but give each dictation session its own decoder.
export function englishModel() {
  loading ??= loadModel().catch((error) => {
    loading = undefined
    return Promise.reject(error)
  })
  return loading
}

export function localSpeech(
  model: VoskClient,
  audio: AudioContext,
  source: MediaStreamAudioSourceNode,
  signal: AbortSignal,
  update: (text: string, final: boolean) => void,
  finish: (error?: string) => void
) {
  const recognizer = new model.KaldiRecognizer(audio.sampleRate)
  const processor = audio.createScriptProcessor(4096, 1, 1)
  let stopping = false
  const disconnect = () => {
    processor.onaudioprocess = null
    source.disconnect(processor)
    processor.disconnect()
  }
  signal.addEventListener(
    'abort',
    () => {
      if (!stopping) disconnect()
      recognizer.remove()
    },
    { once: true }
  )
  recognizer.on('partialresult', (msg) => {
    if (msg.event === 'partialresult' && !signal.aborted)
      update(msg.result.partial, false)
  })
  recognizer.on('result', (msg) => {
    if (msg.event !== 'result' || signal.aborted) return
    if (msg.result.text) update(msg.result.text, true)
    if (stopping) finish()
  })
  recognizer.on('error', () => finish('Speech recognition failed. Try again.'))
  processor.onaudioprocess = (event) =>
    recognizer.acceptWaveform(event.inputBuffer)
  source.connect(processor)
  processor.connect(audio.destination)
  return () => {
    stopping = true
    disconnect()
    recognizer.retrieveFinalResult()
  }
}
