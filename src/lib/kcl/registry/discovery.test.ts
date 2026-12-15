import { waitForProjectShellSettled } from '@src/lib/projectSession/next/feature'
import { Registry } from 'plankton'
import { expect, it, vi } from 'vitest'
import { kclEditorsExtension } from '@src/lib/kcl/registry'
import { editorViewsFacet } from '@src/lib/editors/registry/contract'

// Keep the scene and renderer imports real so discovery exercises their module dependencies.
// Discovery runs before the global App is constructed. An import back into
// boot would create the app while its registry modules are still evaluating.
vi.mock('@src/lib/boot', () => {
  throw new Error('Registry discovery must not import the global app')
})
const initialization = vi.hoisted(() =>
  vi.fn(() => {
    throw new Error('Registry discovery must not initialize WASM')
  })
)
vi.mock('@src/lang/wasmUtils', () => ({ initialiseWasm: initialization }))

it('discovers the real Modeling presentation without starting the app or WASM', async () => {
  const registry = new Registry()
  try {
    await registry.configure([kclEditorsExtension])
    await waitForProjectShellSettled(registry, new AbortController().signal)
    expect(registry.get(editorViewsFacet).map((view) => view.id)).toEqual(
      expect.arrayContaining([
        'kcl.modeling',
        'kcl.variables',
        'kcl.logs',
        'kcl.debug',
      ])
    )
    expect(initialization).not.toHaveBeenCalled()
  } finally {
    await registry.dispose()
  }
})
