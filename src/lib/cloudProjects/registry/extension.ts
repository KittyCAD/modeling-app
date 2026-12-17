import { cloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import { effect } from '@preact/signals-core'
import { watchProjectEvents } from '@src/lib/cloudProjects/runtime/events'
import { createCloudProjectsServices } from '@src/lib/cloudProjects/service'
import fsZds from '@src/lib/fs-zds'
import { observations as authObservations } from '@src/lib/auth/registry/contract'
import { fileOperationsMountsFacet } from '@src/registry/contracts/fileOperations'
import {
  factory as defineFactory,
  contribute,
  provide,
  type Factory,
} from 'plankton'
export const cloudProjectsExtension: Factory = defineFactory({
  dependencies: { auth: authObservations },
  key: 'cloud-projects-storage',
  create: ({ auth: authInputs }) => {
    const auth = authInputs.authService.current
    const services = createCloudProjectsServices(fsZds, () => ({
      enabled: true,
      token: auth.value?.token.value,
      accountId: auth.value?.user.value?.id || auth.value?.token.value,
    }))
    return {
      start: () =>
        effect(() => {
          const session = auth.value
          if (!session?.isLoggedIn.value) return
          return watchProjectEvents(
            session.token.value,
            services.notifyRemoteChange
          )
        }),
      items: [
        contribute(fileOperationsMountsFacet, () => services.mount),
        provide(cloudStorageService, services.cloud),
      ],
      dispose: services.dispose,
    }
  },
})
