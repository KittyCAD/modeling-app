import { contribute, factory } from 'plankton'
import { effect } from '@preact/signals-core'
import { observations as authInputs } from '@src/lib/auth/registry/contract'
import { observations as userInputs } from '@src/registry/contracts/userFeatures'
import { languageServersFacet } from '@src/lib/lsp/registry/contract'
import type { openKclLanguageWorker } from '@src/lib/kcl/lsp/worker'
import {
  waitForSettledKclRuntimeFlags,
  kclRuntimeFlagsFromUserFeatures,
  kclRuntimeFlagsEqual,
} from '@src/lib/kclRuntimeFlags'
import { reportRejection } from '@src/lib/trap'

export const kclLanguageServer = factory({
  key: 'kcl.language-services',
  dependencies: { auth: authInputs, users: userInputs },
  create: ({ auth, users }) => ({
    items: [
      contribute(languageServersFacet, () => ({
        id: 'kcl',
        matches: ({ languageId }) => languageId === 'kcl',
        connect: (files, publish) =>
          effect(() => {
            const token = auth.authService.current.value?.token.value
            const features = users.userFeaturesService.current.value
            if (!token || !features || typeof Worker === 'undefined') return
            const startup = new AbortController()
            let worker: ReturnType<typeof openKclLanguageWorker>
            let unsubscribe: (() => void) | undefined
            void Promise.all([
              waitForSettledKclRuntimeFlags(features, startup.signal),
              import('@src/lib/kcl/lsp/worker'),
              import('@src/lib/kcl/lsp/extensions'),
              import('@src/lib/kcl/lsp/diagnostic'),
            ])
              .then(
                ([
                  ,
                  { openKclLanguageWorker },
                  { kclExtensions },
                  { kclDiagnostic },
                ]) => {
                  if (startup.signal.aborted) return
                  unsubscribe = effect(() => {
                    const flags = kclRuntimeFlagsFromUserFeatures(features)
                    if (worker && kclRuntimeFlagsEqual(worker.flags, flags))
                      return
                    publish(undefined)
                    worker?.dispose()
                    worker = openKclLanguageWorker(token, flags, files)
                    publish({
                      transport: worker.transport,
                      requireDiagnosticVersion: true,
                      diagnostic: kclDiagnostic,
                      extensions: kclExtensions(),
                    })
                  })
                }
              )
              .catch(reportRejection)
            return () => {
              startup.abort()
              unsubscribe?.()
              publish(undefined)
              worker?.dispose()
            }
          }),
      })),
    ],
  }),
})
