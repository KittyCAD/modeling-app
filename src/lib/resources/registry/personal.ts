import { computed, signal } from '@preact/signals-core'
import { factory } from 'plankton'
import env, {
  getEnvironmentNameFromEnv,
  onEnvironmentDomainChange,
} from '@src/env'
import { authService } from '@src/lib/auth/registry/contract'
import { isResourceName, personalDirectory } from '@src/lib/resources/directory'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import { observeService } from '@src/registry/inputs'

function scopeName(value: string | undefined) {
  return value && isResourceName(value) ? value : undefined
}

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
    const userId = computed(() => {
      const session = auth.current.value
      return session?.isLoggedIn.value ? session.user.value?.id : undefined
    })
    const account = computed(() => scopeName(userId.value))
    const hostName = computed(() => scopeName(environment.value))
    return {
      start() {
        const unsubscribe = onEnvironmentDomainChange(() => {
          environment.value = domain()
        })
        return () => {
          unsubscribe()
        }
      },
      exports: (namespace: string) => {
        const name = scopeName(namespace)
        return computed(() => {
          const accountId = account.value
          const host = hostName.value
          const storage = files.current.value
          if (!name || !accountId || !host || !storage) return
          return {
            accountId,
            environment: host,
            directory: personalDirectory(storage, name, host, accountId),
          }
        })
      },
    }
  },
})
