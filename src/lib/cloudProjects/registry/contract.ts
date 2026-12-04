import { inputs, observeService } from '@src/registry/inputs'
import type { CloudStorageService } from '@src/lib/cloudProjects/service'
import { contract, service } from 'plankton'

export type { CloudStorageService } from '@src/lib/cloudProjects/service'
export const cloudProjectsContract = contract({
  cloudStorageService: service<CloudStorageService>('cloud-projects.storage'),
  shareProjectMoveService: service<{
    getMoveAction: (
      projectPath: string
    ) => { copy: boolean; open: () => void } | undefined
  }>('cloud-projects.share-move'),
})
export const { cloudStorageService, shareProjectMoveService } =
  cloudProjectsContract

export const observations = inputs({
  cloudStorageService: observeService(cloudStorageService),
})
