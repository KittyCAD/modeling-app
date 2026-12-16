import { cloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import { createCloudProjectsServices } from '@src/lib/cloudProjects/service'
import fsZds from '@src/lib/fs-zds'
import { observations as authObservations } from '@src/lib/auth/registry/contract'
import { withAPIBaseURL } from '@src/lib/withBaseURL'
import { fileOperationsMountsFacet } from '@src/registry/contracts/fileOperations'
import { observations as settingsObservations } from '@src/registry/contracts/settings'
import { observations as wasmObservations } from '@src/registry/contracts/wasm'
import { getKclVersion } from '@src/lang/wasm'
import {
  factory as defineFactory,
  contribute,
  provide,
  type Factory,
} from 'plankton'
export const cloudProjectsExtension: Factory = defineFactory({
  dependencies: {
    auth: authObservations,
    settings: settingsObservations,
    wasm: wasmObservations,
  },
  key: 'cloud-projects-storage',
  create: ({ auth: authInputs, settings: settingsInputs, wasm }) => {
    const auth = authInputs.authService.current
    const services = createCloudProjectsServices(
      fsZds,
      () => ({
        enabled: true,
        baseUrl: withAPIBaseURL(''),
        token: auth.value?.token.value,
        accountId: auth.value?.user.value?.id || auth.value?.token.value,
      }),
      async () => {
        const settings = settingsInputs.settingsService.current.peek()
        if (!settings?.current.peek().modeling.useLocalRenderer.current) return
        const instance = await wasm.wasmPromiseFacet.value
        if (instance) return getKclVersion(instance)
      }
    )
    return {
      items: [
        contribute(fileOperationsMountsFacet, () => services.mount),
        provide(cloudStorageService, services.cloud),
      ],
      dispose: services.dispose,
    }
  },
})
