import {
  FileNotFound,
  type FileContents,
} from '@src/lib/fileSystem/fileOperations'
import { createFilePluginStorage } from '@src/lib/personalPlugins/persistence'
import { compilePlugin } from '@src/lib/personalPlugins/source'

/** Test filesystem boundary retains the actual serialized TOML between application lifetimes. */
export function pluginStorageFixture(initial?: string) {
  let contents = initial
  const files = new Map<string, Uint8Array>()
  const preferencesPath = '/user/personal-plugins.toml'
  const snapshotPath = (reference: string) =>
    `/user/personal-plugins/${reference}.zds.ts`
  let sourceFailure: Error | undefined
  let failure: Error | undefined
  let beforeWrite: (() => Promise<void>) | undefined
  const operations = {
    readFile: async (path: string) => {
      const value =
        path === preferencesPath
          ? contents === undefined
            ? undefined
            : new TextEncoder().encode(contents)
          : files.get(path)
      if (value) return value
      return Promise.reject(
        new FileNotFound({
          path,
          operation: 'read-file',
          message: 'Missing file',
          cause: undefined,
        })
      )
    },
    writeFile: async (path: string, value: FileContents) => {
      if (path !== preferencesPath) {
        if (sourceFailure) return Promise.reject(sourceFailure)
        files.set(
          path,
          typeof value === 'string'
            ? new TextEncoder().encode(value)
            : new Uint8Array(value)
        )
        return
      }
      if (failure) return Promise.reject(failure)
      await beforeWrite?.()
      contents =
        typeof value === 'string' ? value : new TextDecoder().decode(value)
    },
    remove: async (path: string) => {
      files.delete(path)
    },
  }
  return {
    operations,
    files,
    snapshotPath,
    failSourceWrites: (error: Error | undefined) => {
      sourceFailure = error
    },
    storage: createFilePluginStorage(operations, preferencesPath, snapshotPath),
    get contents() {
      return contents
    },
    set contents(value: string | undefined) {
      contents = value
    },
    beforeWrite: (hook: (() => Promise<void>) | undefined) => {
      beforeWrite = hook
    },
    failWrites: (error: Error | undefined) => {
      failure = error
    },
  }
}

export function helloPlugin(
  message = 'Hello!',
  permissions = ['ui.notify'],
  id = 'hello'
) {
  return `export default {
  metadata: {
    id: "${id}",
    name: "Hello",
    apiVersion: 1,
    permissions: ${JSON.stringify(permissions)},
  },
  activate: zds => zds.contribute('command', { id: 'hello', title: 'Say hello', run: () => zds.ui.notify(${JSON.stringify(message)}) }),
}`
}

export async function compiledHello(
  message = 'Hello!',
  permissions = ['ui.notify']
) {
  return compilePlugin(helloPlugin(message, permissions))
}
