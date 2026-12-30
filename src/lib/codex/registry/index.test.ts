import { expect, it, vi } from 'vitest'
import { plugins, Registry } from 'plankton'
import { settingsFacet } from '@src/registry/contracts/settings'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'
import codex from '@src/lib/codex/registry'

vi.mock('@src/lib/isDesktop', () => ({ isDesktop: () => true }))

it('adds an optional desktop project Area and removes it when disabled', async () => {
  const registry = new Registry()
  try {
    await registry.configure(codex)
    const toggle = registry.required(registry.get(plugins)[0].service)
    const setting = registry.get(settingsFacet).plugins.codex.createSetting()
    expect(setting.default).toBe(false)
    expect(setting.hideOnPlatform).toBe('web')
    expect(registry.get(workspaceAreasFacet)).toHaveLength(0)
    await toggle.enable()
    expect(registry.get(workspaceAreasFacet)).toMatchObject([
      { scope: 'project', id: 'codex' },
    ])
    await toggle.disable()
    expect(registry.get(workspaceAreasFacet)).toHaveLength(0)
    await toggle.enable()
    expect(registry.get(workspaceAreasFacet)).toHaveLength(1)
  } finally {
    await registry.dispose()
  }
})
