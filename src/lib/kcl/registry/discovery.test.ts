import { Registry } from 'plankton'
import { expect, it, vi } from 'vitest'
import { executorCapabilityFacet } from '@src/lib/executors/registry/contract'
import kclExtension, { kclEditorsExtension } from '@src/lib/kcl/registry'
import {
  layoutAreaLibraryFacet,
  layoutContributionsFacet,
} from '@src/lib/layout/registry/contract'
import { workspaceAreasFacet } from '@src/lib/editors/registry/contract'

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
    expect(registry.get(workspaceAreasFacet).map((view) => view.id)).toEqual(
      expect.arrayContaining([
        'kcl.modeling',
        'kcl.vertical',
        'kcl.variables',
        'kcl.feature-tree',
        'kcl.bodies',
        'kcl.logs',
        'kcl.named-views',
        'kcl.debug',
      ])
    )
    expect(
      registry.get(executorCapabilityFacet).map((capability) => capability.id)
    ).toContain('kcl.vertical')
    expect(initialization).not.toHaveBeenCalled()
  } finally {
    await registry.dispose()
  }
})

it('offers the classic assembly pane alongside the workspace Area', async () => {
  const registry = new Registry()
  try {
    await registry.configure(kclExtension)
    expect(registry.get(workspaceAreasFacet).map((view) => view.id)).toContain(
      'kcl.vertical'
    )
    const area = registry.get(layoutAreaLibraryFacet)['assembly-explorer']
    expect(area.hide()).toBe(false)
    expect(registry.get(layoutContributionsFacet)).toContainEqual(
      expect.objectContaining({
        kind: 'area',
        pane: expect.objectContaining({
          label: 'Assembly Explorer',
          areaType: 'assembly-explorer',
        }),
        placement: { targetPaneId: 'left-toolbar', afterId: 'files' },
      })
    )
    expect(initialization).not.toHaveBeenCalled()
  } finally {
    await registry.dispose()
  }
})
