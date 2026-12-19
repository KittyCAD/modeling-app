import { versionHistorySourcesFacet } from '@src/lib/versionControl/registry/contract'
import { cloudVersionHistory } from '@src/lib/cloudProjects/registry/versionHistory'
import { cloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import { createCloudProjectsServices } from '@src/lib/cloudProjects/service'
import fsZds from '@src/lib/fs-zds'
import { observations as authObservations } from '@src/lib/auth/registry/contract'
import { fileOperationsMountsFacet } from '@src/registry/contracts/fileOperations'
import { editorReadOnlyPoliciesFacet } from '@src/lib/editors/registry/contract'
import { signal } from '@preact/signals-core'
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
      items: [
        contribute(versionHistorySourcesFacet, () =>
          cloudVersionHistory(services.cloud.versions)
        ),
        contribute(fileOperationsMountsFacet, () => services.mount),
        contribute(fileOperationsMountsFacet, () => services.versionMount),
        contribute(editorReadOnlyPoliciesFacet, () => ({
          id: 'cloud-projects.saved-version',
          matches: ({ src }) =>
            src.startsWith(services.versionMount.root + fsZds.sep),
          readOnly: signal(true),
        })),
        provide(cloudStorageService, services.cloud),
      ],
      dispose: services.dispose,
    }
  },
})
