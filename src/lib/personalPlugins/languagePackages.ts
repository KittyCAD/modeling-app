import { signal, type Signal } from '@preact/signals-core'
import { URI } from 'vscode-uri'
import fsZds from '@src/lib/fs-zds'
import type { PreviewSources } from '@src/lib/personalPlugins/packageSources'

/** Only Builder's resolved, bounded graph crosses into the language worker. */
export interface LanguagePackage {
  controller: string
  modules: { uri: string; name: string; text: string }[]
}
const snapshots = new WeakMap<
  AbortSignal,
  Signal<Map<string, LanguagePackage>>
>()
export function languagePackages(opening: AbortSignal) {
  let state = snapshots.get(opening)
  if (!state) {
    state = signal(new Map<string, LanguagePackage>())
    snapshots.set(opening, state)
  }
  return state
}
export function publishPackage(
  opening: AbortSignal,
  entry: string,
  sources?: PreviewSources
) {
  if (opening.aborted) return
  const state = languagePackages(opening)
  const next = new Map(state.peek())
  next.delete(entry)
  if (sources) {
    const { controller, view } = sources
    const folder = fsZds.dirname(entry)
    next.set(entry, {
      controller: controller.entry,
      modules: Object.entries({ ...controller.files, ...view.files }).map(
        ([name, text]) => ({
          name,
          text,
          uri: URI.file(fsZds.join(folder, name)).toString(),
        })
      ),
    })
  }
  state.value = next
}
