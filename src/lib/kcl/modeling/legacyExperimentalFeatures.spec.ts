import { afterEach, expect, it, vi } from 'vitest'
// The manager fixture supplies its own App; importing the global browser App would start unrelated services.
vi.mock('@src/lib/boot', () => ({ useApp: vi.fn(), useSingletons: vi.fn() }))
import { createKclManagerTestHarness } from '@src/lang/testHelpers/kclManagerTestHarness'
import { setLegacyExperimentalFeatures } from '@src/lib/kcl/modeling/legacyExperimentalFeatures'
import { parse } from '@src/lang/wasm'
import { undo } from '@codemirror/commands'

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it('saves an annotation-only file after toggling experimental features, and saves undo too', async () => {
  vi.useFakeTimers()
  const { app, kclManager: manager } = createKclManagerTestHarness('')
  const path = '/tmp/experimental-features.kcl'
  manager.path = path
  let disk = ''
  vi.spyOn(manager.textFileIO, 'read').mockImplementation(async () => disk)
  const write = vi
    .spyOn(manager.textFileIO, 'write')
    .mockImplementation(async (_path, text) => {
      disk = text
    })
  try {
    expect(
      await setLegacyExperimentalFeatures(manager, { type: 'Warn' })
    ).toBeUndefined()
    await manager.flushWriteToFile()
    expect(write).toHaveBeenCalledWith(
      path,
      expect.stringContaining('experimentalFeatures = warn')
    )
    expect(disk).toBe(manager.code)
    const warnSource = disk
    const parsed = parse(disk, await manager.wasmInstancePromise)
    if (parsed instanceof Error) throw parsed
    expect(parsed.program?.body).toHaveLength(0)

    expect(
      await setLegacyExperimentalFeatures(manager, { type: 'Allow' })
    ).toBeUndefined()
    await manager.flushWriteToFile()
    expect(disk).toContain('experimentalFeatures = allow')
    expect(undo(manager.editorView)).toBe(true)
    await manager.flushWriteToFile()
    expect(disk).toBe(warnSource)
  } finally {
    manager.close()
    await app.dispose()
  }
})

it('does not overwrite a file selected while the codemod was waiting for WASM', async () => {
  const { app, kclManager: manager } = createKclManagerTestHarness('')
  const wasm = await manager.wasmInstancePromise
  const pendingWasm = Promise.withResolvers<typeof wasm>()
  manager.wasmInstancePromise = pendingWasm.promise
  manager.path = '/tmp/first.kcl'
  try {
    const pending = setLegacyExperimentalFeatures(manager, { type: 'Warn' })
    manager.path = '/tmp/second.kcl'
    manager.updateCodeEditor('answer = 42', {
      shouldExecute: false,
      shouldWriteToDisk: false,
    })
    pendingWasm.resolve(wasm)
    expect(await pending).toBeInstanceOf(Error)
    expect(manager.code).toBe('answer = 42')
  } finally {
    pendingWasm.resolve(wasm)
    manager.close()
    await app.dispose()
  }
})
