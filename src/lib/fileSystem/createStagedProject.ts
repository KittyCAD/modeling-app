import { DUPLICATE_PROJECT_TEMPORARY_PREFIX } from '@src/lib/constants'
import { errorCode, FileIoFailure } from '@src/lib/fileSystem/fileSystem'
import fsZds from '@src/lib/fs-zds'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import { v4 } from 'uuid'

/** Publish a populated project by renaming its hidden sibling directory. */
export async function createStagedProject(
  operations: Pick<
    FileOperationsRegistryService,
    'createDirectory' | 'rename' | 'remove'
  >,
  projectPath: string,
  populate: (temporaryPath: string) => Promise<void>
): Promise<void> {
  // Keep staging at least as wide as the ASCII copy name so rename cannot lengthen child paths.
  const temporaryPath = fsZds.join(
    fsZds.dirname(projectPath),
    `${DUPLICATE_PROJECT_TEMPORARY_PREFIX}${v4()}`.padEnd(
      fsZds.basename(projectPath).length,
      '-'
    )
  )
  await operations.createDirectory(temporaryPath)
  try {
    await populate(temporaryPath)
    await operations.rename(temporaryPath, projectPath)
  } catch (error) {
    await operations.remove(temporaryPath).catch(() => undefined)
    if (
      error instanceof FileIoFailure &&
      errorCode(error.cause) === 'ENAMETOOLONG'
    ) {
      const message =
        'A project path is too long. Shorten a file or folder name and try again.'
      return Promise.reject(
        new FileIoFailure({ ...error, cause: error.cause, message })
      )
    }
    return Promise.reject(error)
  }
}
