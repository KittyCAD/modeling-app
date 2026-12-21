import { App } from '@src/lib/app'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { SettingsView } from '@src/routes/Settings'
import { createTestWasmRegistryItem, loadWasm } from '@src/unitTestUtils'
import userEvent from '@testing-library/user-event'
import { act, render, screen, within } from '@testing-library/react'
import { createZdsPlugin } from '@src/registry/createZdsPlugin'
import { factory, plugins } from 'plankton'
import { MemoryRouter } from 'react-router-dom'
import { expect, it, vi } from 'vitest'

vi.mock(import('@src/lib/settings/settingsUtils'), async (original) => ({
  ...(await original()),
  saveSettings: vi.fn(),
}))
let app: App
vi.mock('@src/lib/boot', () => ({
  useApp: () => app,
  useSingletons: () => app.singletons,
}))

it('keeps the saved preference on after a load failure and clears the warning on retry', async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  let fail = true
  const example = createZdsPlugin({
    id: 'example',
    title: 'Example plugin',
    description: 'Demonstrates how a plugin load failure appears in Settings.',
    defaultSetting: 'off',
    items: [
      factory({
        create: () => {
          if (fail) throw new Error('Test load failure')
          return { items: [] }
        },
      }),
    ],
  })
  app = App.fromProvided({
    registryOverrides: [createTestWasmRegistryItem(loadWasm()), example],
  })
  try {
    await expect
      .poll(() => app.settings.actor.getSnapshot().matches('idle'))
      .toBe(true)
    await app.registryReady
    const plugin = app.registry
      .get(plugins)
      .find((item) => item.id === 'example')
    if (!plugin) throw new Error('Missing example plugin')
    const controller = app.registry.required(plugin.service)
    const view = render(
      <MemoryRouter initialEntries={['/home/settings?tab=plugins']}>
        <SettingsView projectPath="/project" />
      </MemoryRouter>
    )
    const toggle = within(
      screen.getByRole('heading', { name: 'Example plugin' }).parentElement!
    ).getByRole('checkbox')
    expect(toggle).not.toBeChecked()
    expect(screen.queryByRole('alert')).toBeNull()
    await userEvent.click(toggle)
    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to load')
    expect(toggle).toBeChecked()
    expect(controller.active.value).toBe(false)
    await act(async () => {
      await app.registryReady
    })
    fail = false
    await userEvent.click(toggle)
    expect(toggle).not.toBeChecked()
    expect(screen.queryByRole('alert')).toBeNull()
    await act(async () => {
      await app.registryReady
    })
    await userEvent.click(toggle)
    await act(async () => {
      await app.registryReady
    })
    expect(controller.active.value).toBe(true)
    expect(screen.queryByRole('alert')).toBeNull()
    view.unmount()
  } finally {
    await app.dispose()
  }
})
