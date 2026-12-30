import { browserSaveFile } from '@src/lib/browserSaveFile'
import { EXPORT_TOAST_MESSAGES } from '@src/lib/constants'
import { ensureDirectory } from '@src/lib/fileSystem/ensureDirectory'
import fsZds from '@src/lib/fs-zds'
import type ModelingAppFile from '@src/lib/modelingAppFile'
import type { Notifications } from '@src/lib/notifications/registry/contract'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import JSZip from 'jszip'
import toast from 'react-hot-toast'

interface ExportFeedback {
  notifications?: Pick<Notifications, 'info'>
  signal?: AbortSignal
  onError?: (message: string) => void
}

const save_ = async (
  fileOperations: FileOperationsRegistryService,
  file: ModelingAppFile,
  toastId: string,
  { notifications, signal, onError }: ExportFeedback
) => {
  try {
    if (signal?.aborted) return toast.dismiss(toastId)
    if (window.electron) {
      const extension = file.name.split('.').pop() || null
      let extensions: string[] = []
      if (extension !== null) {
        extensions.push(extension)
      }

      if (window.electron.process.env.NODE_ENV === 'test') {
        // Skip file picker, save to the test dir downloads directory
        const testSettingsPath = await window.electron.getAppTestProperty(
          'TEST_SETTINGS_FILE_KEY'
        )
        const downloadDir = fsZds.join(
          testSettingsPath,
          'downloads-during-playwright'
        )
        await ensureDirectory(fileOperations, downloadDir)
        await fileOperations.writeFile(
          fsZds.join(downloadDir, file.name),
          file.contents
        )
        toast.success(EXPORT_TOAST_MESSAGES.SUCCESS + ' [TEST]', {
          id: toastId,
          duration: 10_000,
        })
        return
      }

      // Open a dialog to save the file.
      toast.loading(EXPORT_TOAST_MESSAGES.CHOOSE_LOCATION, { id: toastId })
      notifications?.info(`${file.name} is ready to save.`, {
        toast: false,
        push: { desktop: true },
      })
      const filePathMeta = await window.electron.save({
        defaultPath: file.name,
        filters: [
          {
            name: 'model',
            extensions: extensions,
          },
        ],
      })

      if (filePathMeta.canceled || signal?.aborted)
        return toast.dismiss(toastId)

      // Write the file.
      await fileOperations.writeFile(filePathMeta.filePath, file.contents)
      if (signal?.aborted) return toast.dismiss(toastId)
      toast.success(EXPORT_TOAST_MESSAGES.SUCCESS, { id: toastId })
    } else {
      // Download the file to the user's computer.
      // Now we need to download the files to the user's downloads folder.
      // Or the destination they choose.
      // Iterate over the files.
      // Create a new blob.
      const blob = new Blob([file.contents])
      // Save the file.
      await browserSaveFile(blob, file.name, toastId)
    }
  } catch (e) {
    if (signal?.aborted) return toast.dismiss(toastId)
    console.error('export error', e)
    if (onError) onError(EXPORT_TOAST_MESSAGES.FAILED)
    else toast.error(EXPORT_TOAST_MESSAGES.FAILED, { id: toastId })
  }
}

// Saves files locally from an export call.
// We override the file's name with one passed in from the client side.
export async function exportSave({
  fileOperations,
  files,
  fileName,
  toastId,
  ...feedback
}: {
  fileOperations: FileOperationsRegistryService
  files: ModelingAppFile[]
  fileName: string
  toastId: string
} & ExportFeedback) {
  if (files.length > 1) {
    let zip = new JSZip()
    for (const file of files) {
      zip.file(file.name, file.contents, { binary: true })
    }
    return zip.generateAsync({ type: 'arraybuffer' }).then((buffer) => {
      return save_(
        fileOperations,
        {
          name: `${fileName || 'output'}.zip`,
          contents: new Uint8Array(buffer),
        },
        toastId,
        feedback
      )
    })
  } else {
    files[0].name = fileName || files[0].name
    return save_(fileOperations, files[0], toastId, feedback)
  }
}
