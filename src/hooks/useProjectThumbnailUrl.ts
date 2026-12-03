import { PROJECT_IMAGE_NAME } from '@src/lib/constants'
import fsZds from '@src/lib/fs-zds'
import { projectThumbnailRevision } from '@src/lib/projectThumbnailRevision'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import type {
  HomeProjectActionsService,
  HomeProjectThumbnail,
} from '@src/registry/contracts/homeProjects'
import { useEffect, useState } from 'react'

export function useProjectThumbnailUrl(
  thumbnail: HomeProjectThumbnail | undefined,
  projectPath: string | undefined,
  fileOperations: Pick<FileOperationsRegistryService, 'stat' | 'readFile'>,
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
        ? fsZds.join(projectPath, PROJECT_IMAGE_NAME)
        : undefined

  useEffect(() => {
    setImageUrl('')
    if (!localThumbnailPath) return

    const thumbnailPath = localThumbnailPath
    let disposed = false
    let createdImageUrl: string | undefined

    async function setupImageUrl() {
      try {
        await fileOperations.stat(thumbnailPath)
        const imageData = await fileOperations.readFile(thumbnailPath)
        const blob = new Blob([new Uint8Array(imageData)], {
          type: 'image/png',
        })

        if (blob.size === 0) {
          return
        }

        createdImageUrl = URL.createObjectURL(blob)
        if (disposed) {
          URL.revokeObjectURL(createdImageUrl)
          return
        }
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
  }, [fileOperations, localThumbnailPath, revision])

  return remoteUrl ?? imageUrl
}
