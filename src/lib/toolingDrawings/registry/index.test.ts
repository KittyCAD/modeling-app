import { expect, it, onTestFinished } from 'vitest'
import { Registry } from 'plankton'
import { areaChoices, resolveWorkspace } from '@src/lib/workspaces/matching'
import {
  workspaceDefinitionsFacet,
  workspaceAreasFacet,
} from '@src/lib/workspaces/registry/contract'
import tooling from '@src/lib/toolingDrawings/registry'

it('offers the sample without an active project and withdraws it with the feature', async () => {
  const registry = new Registry()
  onTestFinished(() => registry.dispose())
  function available() {
    return areaChoices(
      registry.get(workspaceAreasFacet),
      'global',
      []
    ).choices.map(({ id }) => id)
  }
  for (const enabled of [true, false, true]) {
    await registry.configure(enabled ? [tooling] : [])
    const selected = resolveWorkspace(
      registry.get(workspaceDefinitionsFacet),
      { tab: { scope: 'global' } },
      'tooling'
    )
    expect(selected?.id).toBe(enabled ? 'tooling' : undefined)
    expect(available()).toEqual(enabled ? ['tooling.sheet'] : [])
    if (selected)
      expect(selected.layout).toMatchObject({
        kind: 'area',
        scope: 'global',
        areaId: 'tooling.sheet',
      })
  }
})
