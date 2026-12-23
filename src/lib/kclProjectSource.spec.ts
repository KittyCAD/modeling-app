import { signal } from '@preact/signals-core'
import fsZds from '@src/lib/fs-zds'
import { gatherKclProjectSource } from '@src/lib/kclProjectSource'
import { recoverRustContext } from '@src/lib/rustContext'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import {
  buildTheWorldAndNoEngineConnection,
  createProjectForTest,
} from '@src/unitTestUtils'
import { posix } from 'node:path'
import { expect, it, vi } from 'vitest'

it.each(['ready', 'recovering'])(
  'exports current editor imports before another execution (%s runtime)',
  async (runtime) => {
    const world = await buildTheWorldAndNoEngineConnection()
    const { kclManager, rustContext } = world
    const oldCode = 'import height from "a.kcl"\n'
    const currentCode = 'import height from "b.kcl"\n'
    const b =
      'import height as nestedHeight from "nested/main.kcl"\nexport height = nestedHeight\n'
    const nested = 'export height = 5mm\n'
    const relative = vi
      .spyOn(fsZds, 'relative')
      .mockImplementation(posix.relative.bind(posix))
    const resolve = vi
      .spyOn(fsZds, 'resolve')
      .mockImplementation(posix.resolve.bind(posix))
    const dirname = vi
      .spyOn(fsZds, 'dirname')
      .mockImplementation(posix.dirname.bind(posix))
    kclManager.path = '/project/main.kcl'
    kclManager.systemDeps.project = signal(createProjectForTest('/project'))
    try {
      await rustContext.sendOpenProject(kclManager.path, [
        { id: 0, path: kclManager.path, text: oldCode },
        { id: 1, path: '/project/a.kcl', text: 'export height = 1mm\n' },
        { id: 2, path: '/project/b.kcl', text: b },
        { id: 3, path: '/project/nested/main.kcl', text: nested },
      ])
      const execution = vi
        .spyOn(kclManager, 'execState', 'get')
        .mockReturnValue({
          ...kclManager.execState,
          filenames: {
            1: {
              type: 'Local',
              value: '/project/a.kcl',
              original_import_path: 'a.kcl',
            },
          },
        })
      kclManager.updateCodeEditor(currentCode, {
        shouldExecute: false,
        shouldWriteToDisk: false,
      })

      const bundle = await (() => {
        if (runtime === 'ready') return gatherKclProjectSource(kclManager)
        const originalModule = rustContext.wasmInstancePromise
        const replacement = Promise.withResolvers<ModuleType>()
        const recovery = recoverRustContext(rustContext, replacement.promise)
        const bundle = gatherKclProjectSource(kclManager)
        replacement.resolve(originalModule)
        return Promise.all([bundle, recovery]).then(([bundle]) => bundle)
      })()
      expect(bundle.entrypoint).toBe('main.kcl')
      const decoder = new TextDecoder()
      expect(
        Object.fromEntries(
          bundle.files.map(({ path, contents }) => [
            path,
            decoder.decode(Uint8Array.from(contents)),
          ])
        )
      ).toEqual({
        'main.kcl': currentCode,
        'b.kcl': b,
        'nested/main.kcl': nested,
      })
      execution.mockRestore()
    } finally {
      relative.mockRestore()
      resolve.mockRestore()
      dirname.mockRestore()
      kclManager.close()
      rustContext.destroy()
      world.commandBarActor.stop()
      world.settingsActor.stop()
      world.machineManager.stop()
    }
  }
)
