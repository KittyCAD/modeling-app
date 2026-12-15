import {
  LOCAL_PROJECT_THUMBNAIL_PATH,
  PROJECT_IMAGE_NAME,
} from '@src/lib/constants'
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
        ? fsZds.join(projectPath, PROJECT_IMAGE_NAME)
        : undefined
  const artifactPath =
    thumbnail?.type === 'local' && projectPath
      ? fsZds.join(projectPath, LOCAL_PROJECT_THUMBNAIL_PATH)
      : undefined

  useEffect(() => {
    setImageUrl('')
    if (!localThumbnailPath) return

    const paths =
      artifactPath && artifactPath !== localThumbnailPath
        ? [artifactPath, localThumbnailPath]
        : [localThumbnailPath]
    let disposed = false
    let createdImageUrl: string | undefined

    async function setupImageUrl() {
      for (const path of paths) {
        const imageData = await fileOperations
          .readFile(path)
          .catch(() => undefined)
        if (disposed) return
        if (!imageData?.byteLength) continue
        const blob = new Blob([new Uint8Array(imageData)], {
          type: 'image/png',
        })

        createdImageUrl = URL.createObjectURL(blob)
        setImageUrl(createdImageUrl)
        return
      }
    }

    void setupImageUrl()

    return () => {
      disposed = true
      if (createdImageUrl) {
        URL.revokeObjectURL(createdImageUrl)
      }
    }
  }, [fileOperations, localThumbnailPath, artifactPath, revision])

  return remoteUrl ?? imageUrl
}
