import type { ReadonlySignal } from '@preact/signals-core'
import { knownProjects } from '@src/lib/knownProjects/registry'
import type { KnownProjects } from '@src/lib/knownProjects/knownProjects'
import {
  createMountedFileOperations,
  type FileOperationsMount,
} from '@src/lib/fileSystem/mounts'
import { createFileOperationsScheduler } from '@src/lib/fileSystem/scheduler'
import fsZds from '@src/lib/fs-zds'
import type { IZooDesignStudioFS } from '@src/lib/fs-zds/interface'
import { createProjectOperations } from '@src/lib/projectSession/projectOperations'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import {
  observations as fileOperationsObservations,
  fileOperationsService,
  projectOperationsService,
} from '@src/registry/contracts/fileOperations'
import { observations as wasmObservations } from '@src/registry/contracts/wasm'
import { factory as defineFactory, provide } from 'plankton'

/** Coordinates file operations over contributed backings without owning their lifetimes. */
export function createFileOperationsServices(
  paths: IZooDesignStudioFS,
  wasm: () => Promise<ModuleType> = () =>
    Promise.reject(new Error('Missing WASM promise.')),
  mounts: () => readonly FileOperationsMount[] = () => [],
  known?: ReadonlySignal<KnownProjects>
) {
  const scheduler = createFileOperationsScheduler(paths)
  const mounted = createMountedFileOperations(
    scheduler.operations,
    paths,
    mounts
  )
  return {
    operations: mounted.operations,
    projects: createProjectOperations({
      known,
      operations: mounted.operations,
      batch: mounted.batch,
      wasm,
    }),
    dispose: scheduler.dispose,
  }
}
export const createFileOperationsExtension = (backing: IZooDesignStudioFS) =>
  defineFactory({
    dependencies: {
      known: knownProjects,
      wasm: wasmObservations,
      fileOperations: fileOperationsObservations,
    },
    key: 'file-operations-extension',
    create: ({
      known,
      wasm: wasmInputs,
      fileOperations: fileOperationsInputs,
    }) => {
      const services = createFileOperationsServices(
        backing,
        () =>
          wasmInputs.wasmPromiseFacet.value ??
          Promise.reject(new Error('Missing WASM promise.')),
        () => fileOperationsInputs.fileOperationsMountsFacet.value,
        known
      )
      return {
        exports: {
          operations: services.operations,
          projects: services.projects,
        },
        items: [
          provide(projectOperationsService, services.projects),
          provide(fileOperationsService, services.operations),
        ],
        dispose: services.dispose,
      }
    },
  })
export const fileOperationsExtension = createFileOperationsExtension(fsZds)
export default [fileOperationsExtension]
