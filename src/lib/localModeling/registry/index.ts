import { effect } from '@preact/signals-core'
import { authService } from '@src/lib/auth/registry/contract'
import { reportRejection } from '@src/lib/trap'
import { observeService } from '@src/registry/inputs'
import { factory } from 'plankton'

const localModelingExtension = factory({
  dependencies: { auth: observeService(authService) },
  create: ({ auth }) => {
    let generation = 0
    let active = true
    let modelStarted = false
    let stopping = Promise.resolve()
    const enabled =
      !!window.electron ||
      import.meta.env.VERCEL_ENV === 'preview' ||
      (import.meta.env.VERCEL_ENV === 'production' &&
        !!import.meta.env.VITE_LOCAL_MODEL_ASSET_PATH)
    const loadModel = () => import('@src/lib/localModeling/model')

    return {
      start: () =>
        effect(() => {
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
        }),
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
