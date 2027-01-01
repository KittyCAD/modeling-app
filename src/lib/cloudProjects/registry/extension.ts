import { versionHistoryProvider } from '@src/lib/versionControl/registry/provider'
import { cloudVersionHistory } from '@src/lib/cloudProjects/registry/versionHistory'
import { effect } from '@preact/signals-core'
import { observations as authObservations } from '@src/lib/auth/registry/contract'
import { cloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import { createCloudProjectsServices } from '@src/lib/cloudProjects/service'
import fsZds from '@src/lib/fs-zds'
import { userEventsService } from '@src/lib/userEvents/registry/contract'
import { fileOperationsMountsFacet } from '@src/registry/contracts/fileOperations'
import { observeService } from '@src/registry/inputs'
import {
  factory as defineFactory,
  contribute,
  provide,
  type Factory,
} from 'plankton'
export const cloudProjectsExtension: Factory = defineFactory({
  dependencies: {
    auth: authObservations,
    userEvents: observeService(userEventsService),
  },
  key: 'cloud-projects-storage',
  create: ({ auth: authInputs, userEvents }) => {
    const auth = authInputs.authService.current
    const services = createCloudProjectsServices(fsZds, () => ({
      enabled: true,
      token: auth.value?.token.value,
      accountId: auth.value?.user.value?.id || auth.value?.token.value,
    }))
    return {
      start: () =>
        effect(() =>
          userEvents.current.value?.subscribe((event) => {
            if ('project_id' in event)
              services.notifyRemoteChange(event.project_id)
          })
        ),
      items: [
        versionHistoryProvider(
          cloudVersionHistory(services.cloud.versions),
          services.versionMount
        ),
        contribute(fileOperationsMountsFacet, () => services.mount),
        provide(cloudStorageService, services.cloud),
      ],
      dispose: services.dispose,
    }
  },
})
