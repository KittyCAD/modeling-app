import { effect } from '@preact/signals-core'
import { authService } from '@src/lib/auth/registry/contract'
import { localMiniEnabled } from '@src/lib/localModeling/availability'
import { createMiniHistory } from '@src/lib/localModeling/history'
import { miniHistoryService } from '@src/lib/localModeling/registry/contract'
import { personalStorage } from '@src/lib/resources/registry/personal'
import { reportRejection } from '@src/lib/trap'
import { observeService } from '@src/registry/inputs'
import { factory, provide } from 'plankton'

const localModelingExtension = factory({
  dependencies: {
    auth: observeService(authService),
    collection: personalStorage,
  },
  create: ({ auth, collection }) => {
    let generation = 0
    let active = true
    let modelStarted = false
    let stopping = Promise.resolve()
    const enabled = localMiniEnabled(!!window.electron)
    const loadModel = () => import('@src/lib/localModeling/model')
    const history = createMiniHistory(collection('mini-modeling'))

    return {
      items: [provide(miniHistoryService, history)],
      start: () => {
        const stopHistory = history.start()
        const stopModel = effect(() => {
          const loggedIn = enabled && !!auth.current.value?.isLoggedIn.value
          const current = ++generation
          if (!loggedIn) {
            if (modelStarted) {
              modelStarted = false
              stopping = loadModel()
                .then(({ disposeLocalModelingModel }) =>
                  disposeLocalModelingModel()
                )
                .catch(reportRejection)
            }
            return
          }
          modelStarted = true
          void (async () => {
            const { preloadLocalModelingModel } = await loadModel()
            await stopping
            if (active && current === generation)
              await preloadLocalModelingModel()
          })().catch((error: unknown) => {
            if (active && current === generation) reportRejection(error)
          })
        })
        return () => {
          stopHistory()
          stopModel()
        }
      },
      dispose: async () => {
        active = false
        generation++
        if (!modelStarted) {
          await stopping
          return
        }
        await stopping
        const { disposeLocalModelingModel } = await loadModel()
        await disposeLocalModelingModel()
      },
    }
  },
})

export default localModelingExtension
