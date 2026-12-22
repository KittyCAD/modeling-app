import { computed, effect, type ReadonlySignal } from '@preact/signals-core'
import { authService } from '@src/lib/auth/registry/contract'
import { createComposerDrafts } from '@src/lib/zookeeper/composerDrafts'
import { discardDictation } from '@src/lib/zookeeper/components/ComposerDictation'
import { observeService } from '@src/registry/inputs'
import { personalCollectionsFacet } from '@src/lib/resources/registry/contract'
import { personalStorage } from '@src/lib/resources/registry/personal'
import {
  draftPersistence,
  draftsNamespace,
} from '@src/lib/zookeeper/draftPersistence'
import { contribute, factory, provide, service } from 'plankton'

export const composerDraftService = service<{
  current: ReadonlySignal<ReturnType<typeof createComposerDrafts>['drafts']>
}>('zookeeper.composer-drafts')

export const composerDrafts = factory({
  dependencies: { storage: personalStorage, auth: observeService(authService) },
  create({ storage, auth }) {
    const scope = storage(draftsNamespace)
    // Without a file provider, a live draft still belongs to one account.
    const owner = computed(() => {
      const resource = scope.value
      if (resource) return resource
      const account = auth.current.value
      return account?.isLoggedIn.value ? account.user.value?.id : undefined
    })
    const session = computed(() => {
      const current = owner.value
      const persistence =
        typeof current === 'object' ? draftPersistence(current) : undefined
      return { ...createComposerDrafts(persistence?.save), persistence }
    })
    return {
      items: [
        contribute(personalCollectionsFacet, () => ({
          id: draftsNamespace,
          label: 'Zookeeper drafts',
          directory: () => scope.value?.directory,
        })),
        provide(composerDraftService, {
          current: computed(() => session.value.drafts),
        }),
      ],
      start: () =>
        effect(() => {
          const current = session.value
          current.persistence?.load(current.restore)
          return () => current.dispose(discardDictation)
        }),
    }
  },
})
