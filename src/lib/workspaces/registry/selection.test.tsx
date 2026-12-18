import { render, screen, cleanup } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useSignals } from '@preact/signals-react/runtime'
import { Registry, provide } from 'plankton'
import { afterEach, expect, it, onTestFinished } from 'vitest'
import { createTestSettings } from '@src/lib/kcl/testFixtures'
import { homeWorkspaceFor } from '@src/lib/home/registry/workspace'
import { createSettings } from '@src/lib/settings/initialSettings'
import {
  settingsFacet,
  settingsService,
} from '@src/registry/contracts/settings'
import { routerService } from '@src/registry/contracts/router'
import { createRouterRegistryService } from '@src/registry/extensions/router'
import workspaces, { workspaceItems } from '@src/lib/workspaces/registry'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { area } from '@src/lib/workspaces/presets'

afterEach(cleanup)

async function setup() {
  const registry = new Registry()
  const settings = createTestSettings()
  const router = createRouterRegistryService()
  await registry.configure([
    workspaces,
    workspaceItems,
    provide(settingsService, settings),
    provide(routerService, router),
  ])
  onTestFinished(() => registry.dispose())
  const context = createSettings(registry.get(settingsFacet))
  settings.current.value = context
  const field = context.layout.workspaces
  function Editor() {
    useSignals()
    const Component = field.Component
    if (!Component) throw new Error('Missing editor')
    return (
      <Component
        registry={registry}
        value={field.currentSignal.value}
        updateValue={(value) => {
          field.user = value
        }}
        settingsContext={context}
        settingsLevel="user"
        category="layout"
        settingName="workspaces"
      />
    )
  }
  return { registry, router, field, Editor }
}

it('edits the active Home layout through Settings without mounting a header or an Area', async () => {
  const { registry, router, field, Editor } = await setup()
  const id = 'user.global.reading'
  router.setLocation({
    ...router.getLocation(),
    pathname: '/home',
    search: '?workspace=' + id,
  })
  field.user = [
    {
      id,
      label: 'Reading',
      defaultVersion: 1,
      defaultScope: 'global',
      layout: area('home.libraries', 'global'),
    },
  ]
  const disconnect = homeWorkspaceFor(registry).connect()
  const tabs = registry.required(workspaceTabsService)
  const current = tabs.selection.value
  if (!current) throw new Error('Home did not select a Workspace')
  expect(current.workspace.label).toBe('Reading')
  const revised = area('home.welcome', 'global')
  current.arrangement.set(revised)
  const user = userEvent.setup()
  render(<Editor />)
  await user.click(screen.getByRole('button', { name: 'Edit' }))
  const input = screen.getByLabelText('Edit Workspace')
  await user.clear(input)
  await user.type(input, 'Browsing')
  await user.click(screen.getByRole('button', { name: 'Update default' }))
  await user.click(screen.getByRole('button', { name: 'Save changes' }))
  expect(field.user).toMatchObject([{ id, label: 'Browsing', layout: revised }])
  expect(tabs.selection.value?.arrangement).toBe(current.arrangement)
  cleanup()
  disconnect()
  expect(tabs.selection.value).toBeUndefined()
})

it('keeps all file rules when renaming a personal Workspace', async () => {
  const { field, Editor } = await setup()
  const workspace = {
    id: 'user.file.review',
    label: 'Review',
    defaultVersion: 1,
    defaultScope: 'file',
    layout: area('editors.code', 'file'),
    fileRules: [
      { kind: 'extension', extension: '.kcl' },
      { kind: 'path', path: 'parts/notes.txt' },
    ],
  } as const
  field.user = [workspace]
  const user = userEvent.setup()
  render(<Editor />)
  await user.click(screen.getByRole('button', { name: 'Edit' }))
  await user.type(screen.getByLabelText('Edit Workspace'), ' files')
  await user.click(screen.getByRole('button', { name: 'Save changes' }))
  expect(field.user).toEqual([{ ...workspace, label: 'Review files' }])
})
