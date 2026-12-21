import { afterEach, expect, it, vi } from 'vitest'
// The manager fixture supplies its own App; importing the global browser App would start unrelated services.
vi.mock('@src/lib/boot', () => ({ useApp: vi.fn() }))
import { createModelingTestHarness } from '@src/lang/testHelpers/modelingTestHarness'
import { setLegacyExperimentalFeatures } from '@src/lib/kcl/modeling/legacyExperimentalFeatures'
import { parse } from '@src/lang/wasm'

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it('undoes experimental features in an annotation-only document', async () => {
  vi.useFakeTimers()
  const { app, kclManager: manager } = createModelingTestHarness('')
  try {
    expect(
      await setLegacyExperimentalFeatures(manager, { type: 'Warn' })
    ).toBeUndefined()
    expect(manager.code).toContain('experimentalFeatures = warn')
    const warnSource = manager.code
    const parsed = parse(warnSource, await manager.wasmInstancePromise)
    if (parsed instanceof Error) throw parsed
    expect(parsed.program?.body).toHaveLength(0)

    expect(
      await setLegacyExperimentalFeatures(manager, { type: 'Allow' })
    ).toBeUndefined()
    expect(manager.code).toContain('experimentalFeatures = allow')
    manager.source.undo()
    expect(manager.code).toBe(warnSource)
  } finally {
    manager.close()
    await app.dispose()
  }
})

it('does not overwrite a file selected while the codemod was waiting for WASM', async () => {
  const { app, kclManager: manager } = createModelingTestHarness('')
  const wasm = await manager.wasmInstancePromise
  const pendingWasm = Promise.withResolvers<typeof wasm>()
  manager.wasmInstancePromise = pendingWasm.promise
  manager.path = '/tmp/first.kcl'
  try {
    const pending = setLegacyExperimentalFeatures(manager, { type: 'Warn' })
    manager.path = '/tmp/second.kcl'
    manager.source.updateCodeEditor('answer = 42', {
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
