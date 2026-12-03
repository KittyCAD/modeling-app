import { appShellRailsFacet } from '@src/registry/contracts/appShell'
import { zookeeperHomeService } from '@src/lib/zookeeper/registry/contract'
import { layoutAreaLibraryFacet } from '@src/registry/contracts/layout'
import { statusBarLocalItemsFacet } from '@src/registry/contracts/statusBar'
import { plugins, Registry } from 'plankton'
import { describe, expect, it } from 'vitest'

describe('zookeeper plugin', () => {
  it('contributes an app rail and credits without a layout pane', async () => {
    const { default: zookeeper } = await import('.')
    const registry = new Registry()
    await registry.configure([zookeeper])

    expect(registry.get(appShellRailsFacet)).toMatchObject([
      { id: 'zookeeper' },
    ])
    expect(
      registry.required(zookeeperHomeService).conversationsFor({
        id: 'project',
        name: 'Project',
        projectPath: '/project',
        source: 'local',
        status: 'local',
        readWriteAccess: true,
      })
    ).toEqual([])
    expect(registry.get(layoutAreaLibraryFacet).ttc).toBeUndefined()
    expect(
      registry.get(statusBarLocalItemsFacet).map((item) => item.id)
    ).toContain('zookeeper-credits')
  })

  it('removes and restores the app rail when the plugin is toggled', async () => {
    const { default: zookeeper } = await import('.')
    const registry = new Registry()
    await registry.configure([zookeeper])
    const plugin = registry.get(plugins).find((item) => item.id === 'zookeeper')
    if (!plugin) {
      throw new Error('Expected zookeeper plugin')
    }

    await registry.required(plugin.service).disable()
    expect(registry.get(appShellRailsFacet)).toEqual([])
    expect(
      registry.get(statusBarLocalItemsFacet).map((item) => item.id)
    ).not.toContain('zookeeper-credits')

    await registry.required(plugin.service).enable()
    expect(registry.get(appShellRailsFacet)).toMatchObject([
      { id: 'zookeeper' },
    ])
  })
})
