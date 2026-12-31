import { effect } from '@preact/signals-core'
import { URI } from 'vscode-uri'
import type { LanguageServer } from '@src/lib/lsp/registry/contract'
import { matchesPluginSource } from '@src/lib/personalPlugins/authoring'
import { languagePackages } from '@src/lib/personalPlugins/languagePackages'
import { checkSource } from '@src/lib/personalPlugins/quality'
import PluginWorker from '@src/lib/personalPlugins/language.worker.ts?worker'

export function pluginLanguageServer(
  active: () => AbortSignal | undefined,
  open: (path: string) => void
): LanguageServer {
  return {
    id: 'personalPlugins.typescript',
    matches(context) {
      if (matchesPluginSource(context)) return true
      const opening = active()
      if (!opening || !/\.tsx?$/.test(context.src)) return false
      const uri = URI.file(context.src).toString()
      return [...languagePackages(opening).value.values()].some((group) =>
        group.modules.some((file) => file.uri === uri)
      )
    },
    connect(_files, publish, opening) {
      if (!opening) return () => {}
      const packages = languagePackages(opening)
      const worker = new PluginWorker({ name: 'zds-plugin-language-server' })
      const listeners = new Set<(message: string) => void>()
      worker.onmessage = ({ data }) => {
        const message = JSON.stringify(data)
        for (const receive of listeners) receive(message)
      }
      worker.onerror = () => publish(undefined)
      const stop = effect(() => {
        worker.postMessage({
          jsonrpc: '2.0',
          method: 'zds/packages',
          params: { packages: [...packages.value.values()] },
        })
      })
      publish({
        requireDiagnosticVersion: true,
        openDocument(uri) {
          if (
            opening.aborted ||
            opening !== active() ||
            ![...packages.peek().values()].some((group) =>
              group.modules.some((file) => file.uri === uri)
            )
          )
            return false
          open(URI.parse(uri).fsPath)
          return true
        },
        diagnostic(item, data, doc) {
          if (data !== 'Inherit Studio colors' || item.source !== 'ZDS')
            return item
          return {
            ...item,
            actions: [
              {
                name: data,
                apply(view) {
                  if (view.state.readOnly || !view.state.doc.eq(doc)) return
                  const fix = checkSource('view.tsx', doc.toString()).find(
                    (f) => f.from === item.from && f.to === item.to
                  )?.fix
                  if (!fix) return item
                  view.dispatch({
                    changes: { from: fix.from, to: fix.to, insert: fix.insert },
                    userEvent: 'input.fix',
                  })
                },
              },
            ],
          }
        },
        transport: {
          send: (message) => worker.postMessage(JSON.parse(message)),
          subscribe: (receive) => listeners.add(receive),
          unsubscribe: (receive) => listeners.delete(receive),
        },
      })
      return () => {
        stop()
        listeners.clear()
        worker.terminate()
      }
    },
  }
}
