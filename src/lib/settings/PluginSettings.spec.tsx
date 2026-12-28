import { settingsFacet } from '@src/lib/settings/registry/contract'
import { defineSetting } from '@src/lib/settings/extensionSettings'
import { contribute } from 'plankton'
import { App } from '@src/lib/app'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { createZdsPlugin } from '@src/lib/settings/registry/createZdsPlugin'
import { SettingsView } from '@src/routes/Settings'
import { TestNavigation } from '@src/test-setup/navigation'
import { createTestWasmRegistryItem, loadWasm } from '@src/unitTestUtils'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { factory, plugins } from 'plankton'
import { expect, it, vi } from 'vitest'

vi.mock(import('@src/lib/settings/settingsUtils'), async (original) => ({
  ...(await original()),
  saveSettings: vi.fn(),
}))
let app: App
vi.mock('@src/lib/boot', () => ({
  useApp: () => app,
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
    await expect.poll(() => app.settings.store.idle.peek()).toBe(true)
    await app.registryReady
    const plugin = app.registry
      .get(plugins)
      .find((item) => item.id === 'example')
    if (!plugin) throw new Error('Missing example plugin')
    const controller = app.registry.required(plugin.service)
    const view = render(
      <TestNavigation initialEntries={['/home/settings?tab=plugins']}>
        <SettingsView projectPath="/project" />
      </TestNavigation>
    )
    const toggle = screen.getByRole('checkbox', { name: 'Example plugin' })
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

it('separates local plugins from bundled plugins and saves a local toggle', async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  const example = createZdsPlugin({
    id: 'local-example',
    title: 'Local example',
    origin: 'local',
    description: 'A local plugin',
    defaultSetting: 'off',
    settingsCategories: ['sampleTools'],
    items: [
      contribute(settingsFacet, () => ({
        sampleTools: {
          showGuides: defineSetting({
            defaultValue: true,
            title: 'Show local guides',
            validate: (value) => typeof value === 'boolean',
          }),
        },
      })),
    ],
  })
  app = App.fromProvided({
    registryOverrides: [createTestWasmRegistryItem(loadWasm()), example],
  })
  try {
    await app.settings.store.whenIdle()
    await app.registryReady
    const view = render(
      <TestNavigation initialEntries={['/home?settings=plugins']}>
        <SettingsView projectPath={undefined} />
      </TestNavigation>
    )
    const user = userEvent.setup()
    const editor = screen.getByRole('checkbox', { name: 'Code editor' })
    const editorPage = () =>
      screen.queryByRole('button', { name: 'Code editor' })
    expect(editorPage()).toBeVisible()
    await user.click(editor)
    await act(async () => {
      await app.settings.store.whenIdle()
      await app.registryReady
    })
    expect(editorPage()).toBeNull()
    const searchAutosave = screen.getByRole('combobox', {
      name: 'Search settings',
    })
    await user.type(searchAutosave, 'Autosave')
    await user.click(await screen.findByRole('option', { name: /Autosave/i }))
    expect(screen.getByRole('heading', { name: 'Autosave' })).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Core plugins' }))
    await user.click(screen.getByRole('checkbox', { name: 'Code editor' }))
    await act(async () => {
      await app.settings.store.whenIdle()
      await app.registryReady
    })
    expect(editorPage()).toBeVisible()
    expect(screen.queryByRole('checkbox', { name: 'Local example' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Community plugins' }))
    expect(screen.queryByRole('checkbox', { name: 'Code editor' })).toBeNull()
    const toggle = screen.getByRole('checkbox', { name: 'Local example' })
    const page = () => screen.queryByRole('button', { name: 'Local example' })
    expect(page()).toBeNull()
    expect(toggle).not.toBeChecked()
    await user.click(toggle)
    await act(async () => {
      await app.settings.store.whenIdle()
      await app.registryReady
    })
    expect(toggle).toBeChecked()
    expect(app.settings.get().plugins['local-example'].user).toBe(true)
    expect(
      await screen.findByRole('button', { name: 'Local example' })
    ).toBeVisible()
    const search = screen.getByRole('combobox', { name: 'Search settings' })
    expect(
      screen.getByRole('navigation', { name: 'Settings categories' })
    ).toContainElement(search)
    await user.type(search, 'Show local guides')
    await user.click(
      await screen.findByRole('option', { name: /Show local guides/i })
    )
    expect(
      screen.getByRole('heading', { name: 'Show local guides' })
    ).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Community plugins' }))
    await user.click(screen.getByRole('checkbox', { name: 'Local example' }))
    await act(async () => {
      await app.settings.store.whenIdle()
      await app.registryReady
    })
    expect(page()).toBeNull()
    await user.type(search, 'Show local guides')
    expect(
      screen.queryByRole('option', { name: /Show local guides/i })
    ).toBeNull()
    view.unmount()
  } finally {
    await app.dispose()
  }
})
