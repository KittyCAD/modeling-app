import { computed, effect, type ReadonlySignal } from '@preact/signals-core'
import { authService } from '@src/lib/auth/registry/contract'
import { createComposerDrafts } from '@src/lib/zookeeper/composerDrafts'
import { discardDictation } from '@src/lib/zookeeper/components/ComposerDictation'
import { observeService } from '@src/registry/inputs'
import { factory, provide, service } from 'plankton'

export const composerDraftService = service<{
  current: ReadonlySignal<ReturnType<typeof createComposerDrafts>['drafts']>
}>('zookeeper.composer-drafts')

export const composerDrafts = factory({
  dependencies: { auth: observeService(authService) },
  create({ auth }) {
    const accountId = computed(() => {
      const session = auth.current.value
      return session?.isLoggedIn.value ? session.user.value?.id : undefined
    })
    const session = computed(() => createComposerDrafts(accountId.value))
    return {
      items: [
        provide(composerDraftService, {
          current: computed(() => session.value.drafts),
        }),
      ],
      start: () =>
        effect(() => {
          const drafts = session.value
          return () => drafts.dispose(discardDictation)
        }),
    }
  },
})
