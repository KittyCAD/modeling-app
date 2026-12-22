import { factory, contribute } from 'plankton'
import { effect, signal } from '@preact/signals-core'
import { personalStorage } from '@src/lib/resources/registry/personal'
import {
  personalCollection,
  personalCollectionsFacet,
} from '@src/lib/resources/registry/contract'
import {
  composerBehaviorsFacet,
  type ComposerBehavior,
} from '@src/lib/composer/registry/contract'
import { macroLibrary, namespace } from '@src/lib/macros/library'
import { macroBehavior } from '@src/lib/macros/behavior'
import { reportRejection } from '@src/lib/trap'

export default factory({
  key: namespace,
  dependencies: { collection: personalStorage },
  create({ collection }) {
    const macros = personalCollection(collection, namespace, 'Personal macros')
    const current = signal<ComposerBehavior>(macroBehavior())
    let stop: (() => void) | undefined
    return {
      start() {
        stop = effect(() => {
          const directory = macros.directory()
          if (!directory) {
            current.value = macroBehavior()
            return
          }
          const library = macroLibrary(directory)
          current.value = macroBehavior(library)
          const refresh = () => void library.refresh().catch(reportRejection)
          refresh()
          window.addEventListener('focus', refresh)
          return () => {
            library.dispose()
            window.removeEventListener('focus', refresh)
          }
        })
      },
      dispose() {
        stop?.()
      },
      items: [
        contribute(personalCollectionsFacet, () => macros),
        contribute(composerBehaviorsFacet, () => current.value),
      ],
    }
  },
})
