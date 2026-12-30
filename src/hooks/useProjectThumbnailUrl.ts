import {
  PROJECT_ARTIFACTS_DIRECTORY,
  PROJECT_IMAGE_NAME,
} from '@src/lib/constants'
import fsZds from '@src/lib/fs-zds'
import { projectThumbnailRevision } from '@src/lib/projectThumbnailRevision'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import type { HomeProjectActionsService } from '@src/lib/homeProjects/registry/contract'
import type { ProjectCatalogThumbnail } from '@src/lib/projectLibraries/registry/catalog'
import { useEffect, useState } from 'react'

export function useProjectThumbnailUrl(
  thumbnail: ProjectCatalogThumbnail | undefined,
  projectPath: string | undefined,
  fileOperations: Pick<FileOperationsRegistryService, 'readFile'>,
  remote?: {
    id: string
    watch: HomeProjectActionsService['watchRemoteThumbnail']
  }
) {
  const remoteId = remote?.id
  const watch = remote?.watch
  useEffect(() => {
    if (remoteId) return watch?.(remoteId)
  }, [remoteId, watch])

  const [imageUrl, setImageUrl] = useState('')
  const revision = projectThumbnailRevision(projectPath)
  const remoteUrl = thumbnail?.type === 'remote' ? thumbnail.url : undefined
  const localThumbnailPath =
    thumbnail?.type === 'local'
      ? thumbnail.path
      : !thumbnail && projectPath && revision
        ? fsZds.join(
            projectPath,
            PROJECT_ARTIFACTS_DIRECTORY,
            PROJECT_IMAGE_NAME
          )
        : undefined

  useEffect(() => {
    setImageUrl('')
    if (!localThumbnailPath) return

    const thumbnailPath = localThumbnailPath
    let disposed = false
    let createdImageUrl: string | undefined

    async function setupImageUrl() {
      try {
        const imageData = await fileOperations
          .readFile(thumbnailPath)
          .catch((error: unknown) => {
            // Older projects may still have their only preview at the root.
            if (
              !projectPath ||
              thumbnailPath !==
                fsZds.join(
                  projectPath,
                  PROJECT_ARTIFACTS_DIRECTORY,
                  PROJECT_IMAGE_NAME
                )
            )
              return Promise.reject(error)
            return fileOperations.readFile(
              fsZds.join(projectPath, PROJECT_IMAGE_NAME)
            )
          })
        if (disposed || imageData.byteLength === 0) return
        const blob = new Blob([new Uint8Array(imageData)], {
          type: 'image/png',
        })

        createdImageUrl = URL.createObjectURL(blob)
        setImageUrl(createdImageUrl)
      } catch (e: unknown) {
        console.log(e)
      }
    }

    void setupImageUrl()

    return () => {
      disposed = true
      if (createdImageUrl) {
        URL.revokeObjectURL(createdImageUrl)
      }
    }
  }, [fileOperations, localThumbnailPath, projectPath, revision])

  return remoteUrl ?? imageUrl
}
