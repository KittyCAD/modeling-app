// Saves a file through the File System Access API when possible, then falls
// back to a normal browser download link.
import toast from 'react-hot-toast'

import { EXPORT_TOAST_MESSAGES } from '@src/lib/constants'

const getSuggestedExtension = (suggestedName: string): `.${string}` | null => {
  const finalDotIndex = suggestedName.lastIndexOf('.')
  if (finalDotIndex <= 0 || finalDotIndex === suggestedName.length - 1) {
    return null
  }

  const ext = suggestedName.slice(finalDotIndex + 1).toLowerCase()
  if (!ext) return null

  return `.${ext}`
}

export const getShowSaveFilePickerOptions = (
  suggestedName: string
): SaveFilePickerOptions => {
  const options: SaveFilePickerOptions = {
    suggestedName,
  }

  const extension = getSuggestedExtension(suggestedName)
  if (!extension) {
    return options
  }

  options.types = [
    {
      description: `${extension.slice(1).toUpperCase()} files`,
      accept: {
        'application/octet-stream': [extension],
      },
    },
  ]
  options.excludeAcceptAllOption = true

  return options
}

const errorName = (err: unknown) => {
  if (typeof err === 'object' && err && 'name' in err) {
    return String(err.name)
  }

  return ''
}

const saveWithDownloadLink = (blob: Blob, suggestedName: string) => {
  const blobURL = URL.createObjectURL(blob)
  const a = document.createElement('a')

  a.href = blobURL
  a.download = suggestedName
  a.style.display = 'none'
  document.body.append(a)
  a.click()

  setTimeout(() => {
    URL.revokeObjectURL(blobURL)
    a.remove()
  }, 1000)
}

type BrowserSaveDestination = (
  blob: Blob,
  signal?: AbortSignal
) => Promise<void>

/** Reserve a browser save target while the caller still has user activation. */
export async function prepareBrowserSaveFile(
  suggestedName: string
): Promise<BrowserSaveDestination | null> {
  // Feature detection. The API needs to be supported
  // and the app not run in an iframe.
  const supportsFileSystemAccess =
    'showSaveFilePicker' in window &&
    (() => {
      try {
        return window.self === window.top
      } catch {
        return false
      }
    })()
  const download: BrowserSaveDestination = async (blob, signal) => {
    signal?.throwIfAborted()
    saveWithDownloadLink(blob, suggestedName)
  }
  if (
    supportsFileSystemAccess &&
    window.showSaveFilePicker &&
    !(window as any).playwrightSkipFilePicker
  ) {
    try {
      // Show the file save dialog.
      const handle = await window.showSaveFilePicker(
        getShowSaveFilePickerOptions(suggestedName)
      )
      return async (blob, signal) => {
        signal?.throwIfAborted()
        const writable = await handle.createWritable()
        try {
          signal?.throwIfAborted()
          await writable.write(blob)
          signal?.throwIfAborted()
          await writable.close()
        } catch (error) {
          await writable.abort().catch(() => {})
          return Promise.reject(error)
        }
      }
    } catch (err: unknown) {
      const name = errorName(err)

      if (name === 'AbortError') return null
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        // Slow exports can outlive the user activation required by the picker.
        return download
      }
      return Promise.reject(err)
    }
  }
  return download
}

export const browserSaveFile = async (
  blob: Blob,
  suggestedName: string,
  toastId: string
) => {
  try {
    const save = await prepareBrowserSaveFile(suggestedName)
    if (!save) {
      toast.dismiss(toastId)
      return
    }
    await save(blob)
    toast.success(EXPORT_TOAST_MESSAGES.SUCCESS, { id: toastId })
  } catch (error) {
    const name = errorName(error)
    if (name === 'AbortError') {
      toast.dismiss(toastId)
    } else if (name === 'NotAllowedError' || name === 'SecurityError') {
      saveWithDownloadLink(blob, suggestedName)
      toast.success(EXPORT_TOAST_MESSAGES.SUCCESS, { id: toastId })
    } else {
      console.error(name, error)
      toast.error(EXPORT_TOAST_MESSAGES.FAILED, { id: toastId })
    }
  }
}
