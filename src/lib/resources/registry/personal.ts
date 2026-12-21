import { computed, signal } from '@preact/signals-core'
import { factory } from 'plankton'
import env, {
  getEnvironmentNameFromEnv,
  onEnvironmentDomainChange,
} from '@src/env'
import { authService } from '@src/lib/auth/registry/contract'
import { personalDirectory } from '@src/lib/resources/directory'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import { observeService } from '@src/registry/inputs'

/** A collection follows the signed-in account and storage provider across project changes.
 * Each directory captures its scope so pending operations cannot switch owners. */
export const personalStorage = factory({
  dependencies: {
    auth: observeService(authService),
    files: observeService(fileOperationsService),
  },
  create({ auth, files }) {
    const domain = () => getEnvironmentNameFromEnv(env())
    const environment = signal(domain())
    const account = computed(() => {
      const session = auth.current.value
      return session?.isLoggedIn.value ? session.user.value?.id : undefined
    })
    return {
      start() {
        const unsubscribe = onEnvironmentDomainChange(() => {
          environment.value = domain()
        })
        return () => {
          unsubscribe()
        }
      },
      exports: (namespace: string) =>
        computed(() => {
          const accountId = account.value
          const host = environment.value
          const storage = files.current.value
          if (!accountId || !host || !storage) return
          return {
            accountId,
            environment: host,
            directory: personalDirectory(storage, namespace, host, accountId),
          }
        }),
    }
  },
})
