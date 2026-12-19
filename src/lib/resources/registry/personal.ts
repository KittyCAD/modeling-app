import { signal } from '@preact/signals-core'
import { factory } from 'plankton'
import env, {
  getEnvironmentNameFromEnv,
  onEnvironmentDomainChange,
} from '@src/env'
import { authService } from '@src/lib/auth/registry/contract'
import { personalDirectory } from '@src/lib/resources/directory'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import { observeService } from '@src/registry/inputs'

/** All personal collections share the account and environment boundary. */
export const personalStorage = factory({
  dependencies: {
    auth: observeService(authService),
    files: observeService(fileOperationsService),
  },
  create({ auth, files }) {
    const environment = signal(getEnvironmentNameFromEnv(env()))
    let unsubscribe: (() => void) | undefined
    return {
      start() {
        unsubscribe = onEnvironmentDomainChange(() => {
          environment.value = getEnvironmentNameFromEnv(env())
        })
      },
      dispose() {
        unsubscribe?.()
      },
      exports: (id: string, label: string) => ({
        id,
        label,
        directory() {
          const user = auth.current.value
          const account = user?.isLoggedIn.value && user.user.value?.id
          const storage = files.current.value
          return account && environment.value && storage
            ? personalDirectory(storage, id, [environment.value, account])
            : undefined
        },
      }),
    }
  },
})
