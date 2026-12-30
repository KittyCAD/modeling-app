import { browserSaveFile } from '@src/lib/browserSaveFile'
import { EXPORT_TOAST_MESSAGES } from '@src/lib/constants'
import { ensureDirectory } from '@src/lib/fileSystem/ensureDirectory'
import fsZds from '@src/lib/fs-zds'
import type ModelingAppFile from '@src/lib/modelingAppFile'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import JSZip from 'jszip'
import toast from 'react-hot-toast'

const save_ = async (
  fileOperations: FileOperationsRegistryService,
  file: ModelingAppFile,
  toastId: string
) => {
  try {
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
      const filePathMeta = await window.electron.save({
        defaultPath: file.name,
        filters: [
          {
            name: 'model',
            extensions: extensions,
          },
        ],
      })

      // The user canceled the save.
      // Return early.
      if (filePathMeta.canceled) {
        toast.dismiss(toastId)
        return
      }

      // Write the file.
      await fileOperations.writeFile(filePathMeta.filePath, file.contents)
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
    // TODO: do something real with the error.
    console.error('export error', e)
    toast.error(EXPORT_TOAST_MESSAGES.FAILED, { id: toastId })
  }
}

// Saves files locally from an export call.
// We override the file's name with one passed in from the client side.
export async function exportSave({
  fileOperations,
  files,
  fileName,
  toastId,
}: {
  fileOperations: FileOperationsRegistryService
  files: ModelingAppFile[]
  fileName: string
  toastId: string
}) {
  const limit = 255 - (files.length > 1 ? '.zip'.length : 0)
  const extension = fileName.match(/\.[a-z0-9]+$/i)?.[0] ?? ''
  const suffix = extension.length < limit ? extension : ''
  const stem = fileName.slice(0, fileName.length - suffix.length)
  const buffer = new Uint8Array(limit - suffix.length)
  const { read } = new TextEncoder().encodeInto(stem, buffer)
  fileName = stem.slice(0, read) + suffix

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
        toastId
      )
    })
  } else {
    files[0].name = fileName || files[0].name
    return save_(fileOperations, files[0], toastId)
  }
}
