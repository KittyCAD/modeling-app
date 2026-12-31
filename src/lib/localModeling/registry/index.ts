import { effect } from '@preact/signals-core'
import {
  type AuthRegistryService,
  authService,
} from '@src/lib/auth/registry/contract'
import { createLocalModelingModel } from '@src/lib/localModeling/model'
import { miniModelService } from '@src/lib/localModeling/registry/contract'
import { reportRejection } from '@src/lib/trap'
import { observeService } from '@src/registry/inputs'
import { factory, provide } from 'plankton'

const localModelingExtension = factory({
  dependencies: { auth: observeService(authService) },
  create: ({ auth }) => {
    let generation = 0
    let active = true
    let modelStarted = false
    let activeAuth: AuthRegistryService | undefined
    let activeAccountId: string | undefined
    let stopping = Promise.resolve()
    const enabled =
      !!window.electron ||
      import.meta.env.VERCEL_ENV === 'preview' ||
      (import.meta.env.VERCEL_ENV === 'production' &&
        !!import.meta.env.VITE_LOCAL_MODEL_ASSET_PATH)
    const model = createLocalModelingModel()

    return {
      items: [provide(miniModelService, model)],
      start: () =>
        effect(() => {
          const authSession = auth.current.value
          const accountId =
            enabled && authSession?.isLoggedIn.value
              ? authSession.user.value?.id
              : undefined
          if (authSession === activeAuth && accountId === activeAccountId) {
            return
          }
          activeAuth = authSession
          activeAccountId = accountId
          const current = ++generation
          if (modelStarted) {
            modelStarted = false
            stopping = stopping
              .then(() => model.dispose())
              .catch(reportRejection)
          }
          if (!accountId) {
            return
          }
          modelStarted = true
          void (async () => {
            await stopping
            if (active && current === generation) {
              await model.preload()
            }
          })().catch((error: unknown) => {
            if (active && current === generation) {
              reportRejection(error)
            }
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
        await model.dispose()
      },
    }
  },
})

export default localModelingExtension
