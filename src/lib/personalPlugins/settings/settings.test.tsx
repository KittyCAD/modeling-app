import {
  firstCommand,
  runtimeAccess,
} from '@src/lib/personalPlugins/testCommand'
import { runCommand } from '@src/lib/commands/operation'
import { vi, afterEach, describe, expect, it } from 'vitest'
import toast from 'react-hot-toast'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { factory, Registry } from 'plankton'
import helloSource from '@src/lib/personalPlugins/examples/hello.zds.ts?raw'
import { createPersonalPluginsExtension } from '@src/lib/personalPlugins/registry'
import type { PluginInstallations } from '@src/lib/personalPlugins/installations'
import { PluginSettings } from '@src/lib/personalPlugins/settings/PluginSettings'
import { pluginStorageFixture } from '@src/lib/personalPlugins/testSupport'
import { compilePlugin } from '@src/lib/personalPlugins/source'
import {
  createPluginRuntime,
  type PluginRuntime,
} from '@src/lib/personalPlugins/runtime'
import { commandsFacet } from '@src/registry/contracts/commands'
import { settingsPagesFacet } from '@src/registry/contracts/settingsPages'
import { requireSuccess } from '@src/lib/editors/testViews'

// The shared settings input imports app startup, which loads generated KCL
// bindings. These tests supply their own plugin registry.
vi.mock('@src/lib/boot', () => ({}))
vi.mock('react-hot-toast', () => ({ default: vi.fn(), toast: vi.fn() }))

describe('personal plugin settings', () => {
  const registries: Registry[] = []
  const runtimes: PluginRuntime[] = []
  afterEach(async () => {
    cleanup()
    for (const registry of registries.splice(0)) {
      await registry.dispose()
    }
    for (const runtime of runtimes.splice(0)) runtime.dispose()
    vi.clearAllMocks()
  })
  const open = async (fixture = pluginStorageFixture()) => {
    const registry = new Registry()
    registries.push(registry)
    let manager!: PluginInstallations
    await registry.configure([
      factory({
        dependencies: { host: createPersonalPluginsExtension(fixture.storage) },
        create({ host }) {
          manager = host
          return {}
        },
      }),
    ])
    await manager.settled()
    return { registry, manager, fixture }
  }
  const install = async (
    h: Awaited<ReturnType<typeof open>>,
    text = helloSource
  ) => {
    requireSuccess(
      await h.manager.install(
        requireSuccess(await compilePlugin(text)),
        new Set(['ui.notify'])
      )
    )
    return h.manager.settings.entries.value.at(-1)!.installation.id
  }
  const command = (registry: Registry, id: string) =>
    registry
      .get(commandsFacet)
      .find((command) => command.groupId === `personal.installed-${id}`)!

  it('uses the hello setting immediately and retains it through disable and restart', async () => {
    const h = await open()
    const id = await install(h)
    const original = command(h.registry, id)
    await runCommand(original)
    expect(toast).toHaveBeenLastCalledWith('Hello from a local plugin!')
    requireSuccess(
      await h.manager.settings.setSetting(id, 'greeting', 'Personal greeting')
    )
    expect(command(h.registry, id)).toBe(original)
    await runCommand(original)
    expect(toast).toHaveBeenLastCalledWith('Personal greeting')
    const pageId = h.registry.get(settingsPagesFacet)[0].id
    requireSuccess(await h.manager.settings.setEnabled(id, false))
    expect(h.registry.get(settingsPagesFacet)).toEqual([])
    await h.registry.dispose()
    registries.splice(registries.indexOf(h.registry), 1)
    const next = await open(h.fixture)
    expect(next.registry.get(settingsPagesFacet)).toEqual([])
    requireSuccess(await next.manager.settings.setEnabled(id, true))
    expect(next.registry.get(settingsPagesFacet)[0].id).toBe(pageId)
    expect(next.registry.get(settingsPagesFacet)[0].owner).toEqual({
      kind: 'personal',
      installationId: id,
    })
    await runCommand(command(next.registry, id))
    expect(toast).toHaveBeenLastCalledWith('Personal greeting')
    requireSuccess(await next.manager.settings.resetSetting(id, 'greeting'))
    await runCommand(command(next.registry, id))
    expect(toast).toHaveBeenLastCalledWith('Hello from a local plugin!')
  })

  it('isolates different plugins and rejects undeclared writes', async () => {
    const h = await open()
    const first = await install(h)
    const second = await install(
      h,
      helloSource.replace(
        "metadata: {\n    id: 'hello'",
        "metadata: {\n    id: 'other'"
      )
    )
    requireSuccess(
      await h.manager.settings.setSetting(first, 'greeting', 'First')
    )
    requireSuccess(
      await h.manager.settings.setSetting(second, 'greeting', 'Second')
    )
    expect(
      await h.manager.settings.setSetting(first, `${second}.greeting`, 'Steal')
    ).toBeInstanceOf(Error)
    expect(
      await h.manager.settings.setSetting(first, 'greeting', true)
    ).toBeInstanceOf(Error)
    await runCommand(command(h.registry, first))
    await runCommand(command(h.registry, second))
    expect(vi.mocked(toast).mock.calls.map(([message]) => message)).toEqual([
      'First',
      'Second',
    ])
    requireSuccess(await h.manager.settings.uninstall(first))
    expect(
      requireSuccess(await h.fixture.storage.load()).preferences.settings.map(
        (item) => item.installationId
      )
    ).toEqual([second])
  })

  it('saves a changed greeting on blur and restores the default on reset', async () => {
    const h = await open()
    const id = await install(h)
    render(
      <PluginSettings
        entry={h.manager.settings.entries.value[0]}
        manager={h.manager.settings}
        busy={false}
      />
    )
    expect(screen.getByLabelText('Greeting')).toHaveValue(
      'Hello from a local plugin!'
    )
    fireEvent.change(screen.getByLabelText('Greeting'), {
      target: { value: 'Edited in settings' },
    })
    expect(screen.queryByRole('button', { name: 'Save Greeting' })).toBeNull()
    expect(h.manager.settings.entries.value[0].settingsValues.value).toEqual({})
    fireEvent.blur(screen.getByLabelText('Greeting'))
    await vi.waitFor(() =>
      expect(
        h.manager.settings.entries.value[0].settingsValues.value.greeting
      ).toBe('Edited in settings')
    )
    await runCommand(command(h.registry, id))
    expect(toast).toHaveBeenLastCalledWith('Edited in settings')
    await h.manager.settled()
    fireEvent.click(screen.getByRole('button', { name: 'Reset Greeting' }))
    await vi.waitFor(() =>
      expect(screen.getByLabelText('Greeting')).toHaveValue(
        'Hello from a local plugin!'
      )
    )
  })

  it('flushes a pending edit once when navigation removes the field without blur', async () => {
    const h = await open()
    const id = await install(h)
    const manager = h.manager.settings
    const write = vi.spyOn(manager, 'setSetting')
    const view = render(
      <PluginSettings
        entry={manager.entries.value[0]}
        manager={manager}
        busy={false}
      />
    )
    const input = screen.getByLabelText('Greeting')
    fireEvent.change(input, { target: { value: 'First' } })
    fireEvent.change(input, { target: { value: 'Last' } })
    view.unmount()
    await h.manager.settled()
    expect(write).toHaveBeenCalledTimes(1)
    expect(write).toHaveBeenCalledWith(id, 'greeting', 'Last')
    await runCommand(command(h.registry, id))
    expect(toast).toHaveBeenLastCalledWith('Last')
  })

  it('keeps guest values unchanged when persisting an edit fails', async () => {
    const h = await open()
    const id = await install(h)
    const manager = h.manager.settings
    render(
      <PluginSettings
        entry={manager.entries.value[0]}
        manager={manager}
        busy={false}
      />
    )
    const input = screen.getByLabelText('Greeting')
    h.fixture.failWrites(new Error('Disk full'))
    input.focus()
    fireEvent.change(input, { target: { value: 'Not saved' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(await screen.findByRole('alert')).toHaveTextContent('Disk full')
    expect(input).toHaveValue('Not saved')
    await runCommand(command(h.registry, id))
    expect(toast).toHaveBeenLastCalledWith('Hello from a local plugin!')
    expect(h.manager.settings.entries.value[0].settingsValues.value).toEqual({})
  })

  it('edits boolean and numeric fields and enforces numeric limits', async () => {
    const h = await open()
    const source = helloSource.replace(
      'fields: {',
      "fields: { enabled: { type: 'boolean', title: 'Enabled flag', default: true }, count: { type: 'number', title: 'Count', default: 2, min: 0, max: 5 },"
    )
    await install(h, source)
    render(
      <PluginSettings
        entry={h.manager.settings.entries.value[0]}
        manager={h.manager.settings}
        busy={false}
      />
    )
    fireEvent.click(screen.getByLabelText('Enabled flag'))
    await vi.waitFor(() =>
      expect(
        h.manager.settings.entries.value[0].settingsValues.value.enabled
      ).toBe(false)
    )
    await h.manager.settled()
    fireEvent.change(screen.getByLabelText('Count'), { target: { value: '0' } })
    fireEvent.blur(screen.getByLabelText('Count'))
    await vi.waitFor(() =>
      expect(
        h.manager.settings.entries.value[0].settingsValues.value.count
      ).toBe(0)
    )
    await h.manager.settled()
    fireEvent.change(screen.getByLabelText('Count'), { target: { value: '6' } })
    fireEvent.blur(screen.getByLabelText('Count'))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Enter a value matching this setting'
    )
    expect(h.manager.settings.entries.value[0].settingsValues.value.count).toBe(
      0
    )
  })

  it('supports typed reads during activation and rejects undeclared or mismatched reads', async () => {
    const source = requireSuccess(
      await compilePlugin(`export default {
  metadata: {
    id: "typed",
    name: "Typed",
    apiVersion: 1,
    permissions: ["ui.notify"],
  },
  activate: zds => {
 zds.contribute('settings', {fields:{flag:{type:'boolean',title:'Flag',default:false},count:{type:'number',title:'Count',default:0}}});
 const flag = zds.settings.getBoolean('flag');
 const count = zds.settings.getNumber('count');
 zds.contribute('command',{id:'hello',title:'Hello',run:()=>zds.ui.notify(String(flag)+':'+String(count))});
},
}`)
    )
    const messages: string[] = []
    const runtime = requireSuccess(
      await createPluginRuntime(runtimeAccess(source), (message) =>
        messages.push(message)
      )
    )
    runtimes.push(runtime)
    expect(firstCommand(runtime)()).toBeUndefined()
    expect(messages).toEqual(['false:0'])
    const bad = {
      ...source,
      javascript: source.javascript.replace(
        "getNumber('count')",
        "getString('count')"
      ),
    }
    expect(
      await createPluginRuntime(runtimeAccess(bad), () => {})
    ).toBeInstanceOf(Error)
    const unknown = {
      ...source,
      javascript: source.javascript.replace(
        "getNumber('count')",
        "getNumber('other.count')"
      ),
    }
    expect(
      await createPluginRuntime(runtimeAccess(unknown), () => {})
    ).toBeInstanceOf(Error)
  })
})
