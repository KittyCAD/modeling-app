import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import type { HomeProjectThumbnail } from '@src/registry/contracts/homeProjects'
import { useEffect, useState } from 'react'

export function useProjectThumbnailUrl(
  thumbnail: HomeProjectThumbnail | undefined,
  fileOperations: Pick<FileOperationsRegistryService, 'stat' | 'readFile'>
) {
  const [imageUrl, setImageUrl] = useState('')
  const thumbnailType = thumbnail?.type
  const localThumbnailPath =
    thumbnail?.type === 'local' ? thumbnail.path : undefined
  const remoteThumbnailUrl =
    thumbnail?.type === 'remote' ? thumbnail.url : undefined

  useEffect(() => {
    if (!thumbnailType) {
      setImageUrl('')
      return
    }

    if (thumbnailType === 'remote') {
      setImageUrl(remoteThumbnailUrl ?? '')
      return
    }

    if (!localThumbnailPath) {
      setImageUrl('')
      return
    }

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

    setImageUrl('')
    void setupImageUrl()

    return () => {
      disposed = true
      if (createdImageUrl) {
        URL.revokeObjectURL(createdImageUrl)
      }
    }
  }, [fileOperations, localThumbnailPath, remoteThumbnailUrl, thumbnailType])

  return imageUrl
}
