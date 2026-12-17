import { contribute } from 'plankton'
import { editorLanguagesFacet } from '@src/lib/editors/registry/contract'
import {
  languageServersFacet,
  type LanguageServer,
} from '@src/lib/lsp/registry/contract'
import JsonWorker from '@src/lib/json/worker.ts?worker'

const jsonServer: LanguageServer = {
  id: 'json',
  matches: ({ languageId }) => languageId === 'json',
  connect: (_, publish) => {
    const worker = new JsonWorker({ name: 'json-language-server' })
    const listeners = new Set<(message: string) => void>()
    worker.onmessage = ({ data }) => {
      const message = JSON.stringify(data)
      for (const listener of listeners) listener(message)
    }
    publish({
      transport: {
        send: (message) => worker.postMessage(JSON.parse(message)),
        subscribe: (listener) => listeners.add(listener),
        unsubscribe: (listener) => listeners.delete(listener),
      },
    })
    return () => {
      listeners.clear()
      worker.terminate()
    }
  },
}

export default [
  contribute(editorLanguagesFacet, () => ({
    id: 'json',
    matches: '.json' as const,
    mediaType: 'application/json',
  })),
  contribute(languageServersFacet, () => jsonServer),
]
