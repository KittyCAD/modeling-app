import { appHeaderEndItemsFacet } from '@src/lib/appHeader/registry/contract'
import { areaChoices } from '@src/lib/workspaces/matching'
import {
  workspaceAreasFacet,
  workspaceDefinitionsFacet,
} from '@src/lib/workspaces/registry/contract'
import { commandsFacet } from '@src/registry/contracts/commands'
import { settingsFacet } from '@src/registry/contracts/settings'
import { plugins, Registry } from 'plankton'
import { describe, expect, it, vi } from 'vitest'

describe('Work instructions preview plugin', () => {
  it('installs a workspace, Area, header button and command together, preserving the switch while disabled', async () => {
    vi.stubEnv('VERCEL_ENV', 'preview')
    const registry = new Registry()
    try {
      const { default: extension } = await import(
        '@src/lib/workInstructions/registry'
      )
      await registry.configure([extension])
      const [plugin] = registry.get(plugins)
      expect(plugin).toMatchObject({
        id: 'workInstructions',
        title: 'Work instructions',
      })
      const toggle = registry.required(plugin.service)
      const check = () => {
        expect(toggle.active.value).toBe(true)
        expect(registry.get(appHeaderEndItemsFacet).map((i) => i.id)).toEqual([
          'workInstructions.open',
        ])
        expect(registry.get(commandsFacet)).toMatchObject([
          { name: 'Work instructions', id: 'zds.instructions.open' },
        ])
        const items = registry.get(workspaceAreasFacet)
        expect(items).toMatchObject([
          {
            id: 'workInstructions',
            label: 'Work instructions',
            scope: 'project',
          },
        ])
        expect(areaChoices(items, 'project', []).choices).toHaveLength(1)
        expect(areaChoices(items, 'global', []).choices).toHaveLength(1)
        expect(
          registry
            .get(workspaceDefinitionsFacet)
            .map((item) => item.workspace.defaultScope)
        ).toEqual(['global', 'project'])
      }
      check()
      await toggle.disable()
      expect(registry.get(appHeaderEndItemsFacet)).toEqual([])
      expect(registry.get(commandsFacet)).toEqual([])
      expect(registry.get(workspaceAreasFacet)).toEqual([])
      expect(registry.get(workspaceDefinitionsFacet)).toEqual([])
      expect(
        registry.get(settingsFacet).plugins.workInstructions.createSetting()
          .default
      ).toBe(true)
      await toggle.enable()
      check()
    } finally {
      vi.unstubAllEnvs()
      await registry.dispose()
    }
  })
})
