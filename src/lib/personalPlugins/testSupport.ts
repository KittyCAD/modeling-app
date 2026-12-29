import { createPluginInstallations } from '@src/lib/personalPlugins/installations'
import type { PluginStorage } from '@src/lib/personalPlugins/persistence'
import type { PluginSource } from '@src/lib/personalPlugins/source'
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
      const bytes =
        typeof value === 'string'
          ? new TextEncoder().encode(value)
          : new Uint8Array(value)
      const preferences = path.startsWith(preferencesPath)
      const error = preferences ? failure : sourceFailure
      if (preferences) await beforeWrite?.()
      // A real failed write can leave a truncated file behind.
      files.set(path, error ? bytes.slice(0, 1) : bytes)
      if (error) return Promise.reject(error)
    },
    replace: async (temporary: string, destination: string) => {
      const bytes = files.get(temporary)
      if (!bytes) return Promise.reject(new Error('Missing staged plugin file'))
      if (destination === preferencesPath)
        contents = new TextDecoder().decode(bytes)
      else files.set(destination, bytes)
      files.delete(temporary)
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

export async function installSnapshot(
  storage: PluginStorage,
  source: PluginSource,
  approved: ReadonlySet<string> = new Set(['ui.notify'])
) {
  const manager = createPluginInstallations({
    storage,
    publish: async () => undefined,
    notify: () => {},
  })
  try {
    const error = await manager.restore()
    if (error) return error
    return await manager.install(source, { kind: 'snapshot' }, approved)
  } finally {
    await manager.dispose()
  }
}
