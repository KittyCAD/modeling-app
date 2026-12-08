import {
  browserSaveFile,
  prepareBrowserSaveFile,
} from '@src/lib/browserSaveFile'
import { EXPORT_TOAST_MESSAGES } from '@src/lib/constants'
import { ensureDirectory } from '@src/lib/fileSystem/ensureDirectory'
import fsZds from '@src/lib/fs-zds'
import type ModelingAppFile from '@src/lib/modelingAppFile'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import JSZip from 'jszip'
import toast from 'react-hot-toast'

type ExportDestination = {
  write: (files: ModelingAppFile[], signal?: AbortSignal) => Promise<void>
}

type ExportFileWriter = (
  contents: ModelingAppFile['contents'],
  signal?: AbortSignal
) => Promise<void>

async function prepareDesktopSave(
  fileOperations: FileOperationsRegistryService,
  fileName: string
): Promise<ExportFileWriter | null> {
  const electron = window.electron
  if (!electron) {
    return Promise.reject(new Error('Desktop file saving is unavailable.'))
  }

  if (electron.process.env.NODE_ENV === 'test') {
    const testSettingsPath = await electron.getAppTestProperty(
      'TEST_SETTINGS_FILE_KEY'
    )
    const downloadDir = fsZds.join(
      testSettingsPath,
      'downloads-during-playwright'
    )
    return async (contents, signal) => {
      signal?.throwIfAborted()
      await ensureDirectory(fileOperations, downloadDir)
      signal?.throwIfAborted()
      await fileOperations.writeFile(
        fsZds.join(downloadDir, fileName),
        contents
      )
    }
  }

  const extension = fileName.split('.').pop()
  const destination = await electron.save({
    defaultPath: fileName,
    filters: [{ name: 'model', extensions: extension ? [extension] : [] }],
  })
  if (destination.canceled) return null
  return async (contents, signal) => {
    signal?.throwIfAborted()
    await fileOperations.writeFile(destination.filePath, contents)
  }
}

async function zipFiles(files: ModelingAppFile[]) {
  const zip = new JSZip()
  for (const file of files) {
    zip.file(file.name, file.contents, { binary: true })
  }
  return new Uint8Array(await zip.generateAsync({ type: 'arraybuffer' }))
}

/** Choose the destination before execution, without creating a writable stream. */
export async function prepareExportDestination({
  fileOperations,
  fileName,
  format,
  signal,
}: {
  fileOperations: FileOperationsRegistryService
  fileName: string
  format: { type: string; storage?: string }
  signal?: AbortSignal
}): Promise<ExportDestination | null> {
  signal?.throwIfAborted()
  // Standard glTF writes a separate .bin alongside the .gltf when it has a buffer.
  const archive = format.type === 'gltf' && format.storage === 'standard'
  const suggestedName = archive
    ? `${(fileName || 'output').replace(/\.gltf$/i, '')}.zip`
    : fileName
  let write: ExportFileWriter | null
  if (window.electron) {
    write = await prepareDesktopSave(fileOperations, suggestedName)
  } else {
    const save = await prepareBrowserSaveFile(suggestedName)
    write = save && ((contents, signal) => save(new Blob([contents]), signal))
  }
  signal?.throwIfAborted()
  if (!write) return null
  const writeFile = write

  return {
    async write(files, signal) {
      signal?.throwIfAborted()
      const firstFile = files[0]
      if (!firstFile) {
        return Promise.reject(new Error('Engine returned no files to save.'))
      }
      if (!archive && files.length > 1) {
        return Promise.reject(
          new Error('Engine returned multiple files for a single-file export.')
        )
      }
      const contents = archive ? await zipFiles(files) : firstFile.contents
      signal?.throwIfAborted()
      await writeFile(contents, signal)
    },
  }
}

const save_ = async (
  fileOperations: FileOperationsRegistryService,
  file: ModelingAppFile,
  toastId: string
) => {
  try {
    if (window.electron) {
      const test = window.electron.process.env.NODE_ENV === 'test'
      if (!test) {
        toast.loading(EXPORT_TOAST_MESSAGES.CHOOSE_LOCATION, { id: toastId })
      }
      const write = await prepareDesktopSave(fileOperations, file.name)
      if (!write) {
        toast.dismiss(toastId)
        return
      }
      await write(file.contents)
      toast.success(
        EXPORT_TOAST_MESSAGES.SUCCESS + (test ? ' [TEST]' : ''),
        test ? { id: toastId, duration: 10_000 } : { id: toastId }
      )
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
  if (files.length > 1) {
    return save_(
      fileOperations,
      {
        name: `${fileName || 'output'}.zip`,
        contents: await zipFiles(files),
      },
      toastId
    )
  } else {
    files[0].name = fileName || files[0].name
    return save_(fileOperations, files[0], toastId)
  }
}
