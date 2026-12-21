import { isReservedWindowsDeviceName } from '@src/lib/fileSystem/fileNames'
import fsZds from '@src/lib/fs-zds'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import {
  FileAlreadyExists,
  FileNotFound,
} from '@src/lib/fileSystem/fileOperations'

type Files = Pick<
  FileOperationsRegistryService,
  | 'stat'
  | 'readDirectory'
  | 'readFile'
  | 'createFile'
  | 'writeFile'
  | 'createDirectory'
  | 'remove'
>

/** Resource identifiers are portable file names, never relative paths. */
export type ResourceName = string & { readonly resourceName: unique symbol }

export function isResourceName(name: string): name is ResourceName {
  return (
    /^[a-z0-9][a-z0-9._-]*$/i.test(name) &&
    !name.endsWith('.') &&
    !isReservedWindowsDeviceName(name)
  )
}

export function personalDirectory(
  files: Files,
  namespace: string,
  environment: string,
  accountId: string
) {
  const components = ['resources', namespace, environment, accountId]
  async function base() {
    const { getAppSettingsFilePath } = await import('@src/lib/desktop')
    return fsZds.dirname(await getAppSettingsFilePath())
  }
  async function kind(path: string) {
    try {
      return (await files.stat(path, { followSymlinks: false })).kind
    } catch (error) {
      if (error instanceof FileNotFound) return undefined
      return Promise.reject(error)
    }
  }
  async function directory(create: boolean) {
    if (!components.every(isResourceName))
      return Promise.reject(new Error('Invalid resource namespace'))
    let path = await base()
    for (const part of components) {
      path = fsZds.join(path, part)
      let type = await kind(path)
      if (!type) {
        if (!create) return
        try {
          await files.createDirectory(path)
        } catch (error) {
          if ((await kind(path)) !== 'directory') return Promise.reject(error)
        }
        type = await kind(path)
      }
      if (type !== 'directory')
        return Promise.reject(new Error('Expected a resource directory'))
    }
    return path
  }
  async function locate(name: string, write = false) {
    if (!isResourceName(name))
      return Promise.reject(new Error('Invalid resource name'))
    const root = await directory(write)
    if (!root) return
    const path = fsZds.join(root, name)
    const type = await kind(path)
    if (type && type !== 'file')
      return Promise.reject(new Error('Expected a regular resource file'))
    return type || write ? path : undefined
  }
  return {
    async list() {
      const root = await directory(false)
      return root
        ? (await files.readDirectory(root)).filter(isResourceName)
        : []
    },
    async read(name: string) {
      const path = await locate(name)
      return path
        ? new TextDecoder().decode(await files.readFile(path))
        : undefined
    },
    /** Exclusive creation keeps concurrent requests from replacing a personal document. */
    async create(name: string, text: string): Promise<boolean> {
      const path = await locate(name, true)
      if (!path)
        return Promise.reject(new Error('Resource directory unavailable'))
      try {
        await files.createFile(path, new TextEncoder().encode(text))
        return true
      } catch (error) {
        if (error instanceof FileAlreadyExists) return false
        return Promise.reject(error)
      }
    },
    async write(name: string, text: string): Promise<void> {
      const path = await locate(name, true)
      if (!path)
        return Promise.reject(new Error('Resource directory unavailable'))
      await files.writeFile(path, new TextEncoder().encode(text))
    },
    async remove(name: string) {
      const path = await locate(name)
      if (path) await files.remove(path)
    },
  }
}
export type ResourceDirectory = ReturnType<typeof personalDirectory>
