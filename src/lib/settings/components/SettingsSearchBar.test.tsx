import { projectScope } from '@src/lib/projectSession/registry/projectScope'
import {
  testNavigation,
  TestView,
  TestDialog,
} from '@src/test-setup/navigation'
import { SettingsNavigation } from '@src/lib/settings/SettingsNavigation'
import { signal } from '@preact/signals-core'
import { AllKeybindingsFields } from '@src/lib/settings/components/AllKeybindingsFields'
import { PluginsList } from '@src/lib/settings/components/PluginList'
import { SettingsSearchBar } from '@src/lib/settings/components/SettingsSearchBar'
import { createSettings } from '@src/lib/settings/initialSettings'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Registry } from 'plankton'
import { createZdsPlugin } from '@src/registry/createZdsPlugin'
import { provideKeymapItem } from '@src/registry/contracts/keymap'
import { SettingsView } from '@src/routes/Settings'
import { settingsFacet } from '@src/registry/contracts/settings'
import { afterEach, expect, it, vi } from 'vitest'

let registry: Registry
let router: ReturnType<typeof testNavigation> | undefined
let settings = createSettings()
const send = vi.fn()
const account = signal<{ id: string } | undefined>(undefined)
vi.mock('@src/lib/boot', () => ({
  useApp: () => ({
    registry,
    failedPluginLoads: signal(new Set<string>()),
    auth: {
      useAuthState: () => ({
        matches: (state: string) => state === 'loggedIn',
        context: { user: account.value },
      }),
    },
    settings: { actor: { send }, useSettings: () => settings },
    userFeatures: { useContext: () => ({ featureIds: new Set() }) },
  }),
}))

afterEach(async () => {
  cleanup()
  settings = createSettings()
  send.mockClear()
  account.value = undefined
  router?.dispose()
  router = undefined
  await registry?.dispose()
})

it('lets Settings search take focus while a shortcut edit is pending', async () => {
  registry = new Registry()
  await registry.configure([
    provideKeymapItem({
      id: 'arc',
      command: 'arc',
      title: 'Arc',
      source: 'Test',
      keystrokes: ['a'],
      when: ['code-editor-not-focused'],
    }),
  ])
  router = testNavigation([
    {
      path: '*',
      element: (
        <SettingsNavigation>
          <SettingsSearchBar hasOpenProject />
          <AllKeybindingsFields />
        </SettingsNavigation>
      ),
    },
  ])
  render(<TestView router={router} />)
  const user = userEvent.setup()
  const key = screen.getByRole('button', { name: 'A' })
  await user.click(key)
  await user.keyboard('v')
  const search = screen.getByRole('combobox', { name: 'Search settings' })
  await user.type(search, 'line')
  expect(search).toHaveValue('line')
  expect(key).toHaveTextContent(/^V$/)
  await user.click(
    screen.getByRole('button', { name: 'Cancel keybinding edit' })
  )
  expect(key).toHaveTextContent(/^A$/)
})

it('reveals a repeated settings search result without navigating again', async () => {
  registry = new Registry()
  router = testNavigation(
    [{ path: '*', element: <SettingsView projectPath="/project" /> }],
    { initialEntries: ['/project/cloud-id?settings=user#showSketchGrid'] }
  )
  render(<TestView router={router} />)
  const field = await screen.findByTestId('showSketchGrid')
  const scroll = vi.fn()
  field.scrollIntoView = scroll
  const entry = router.entry.key
  const user = userEvent.setup()
  const search = screen.getByRole('combobox', { name: 'Search settings' })
  await user.type(search, 'Show Sketch Grid')
  const result = await screen.findByRole('option', {
    name: /user.*show sketch grid/i,
  })
  expect(scroll).not.toHaveBeenCalled()
  await user.click(result)
  expect(scroll).toHaveBeenCalledTimes(1)
  expect(router.entry.key).toBe(entry)
})

it.each(['/local/legacy', '/local/%2Fprojects%2Fpart', '/project/cloud-id'])(
  'keeps project options and editor state when searching settings under %s',
  async (base) => {
    registry = new Registry()
    const load = vi.fn()
    router = testNavigation(
      [
        {
          scope: projectScope,
          element: (
            <>
              <input aria-label="Editor draft" defaultValue="saved code" />
              <TestDialog />
            </>
          ),
          dialogs: {
            settings: (
              <SettingsNavigation>
                <SettingsSearchBar hasOpenProject />
              </SettingsNavigation>
            ),
          },
        },
      ],
      {
        loadProject: load,
        initialEntries: [`${base}?pool=existing&tag=one&tag=two&settings=user`],
      }
    )
    render(<TestView router={router} />)
    const draft = await screen.findByRole('textbox', { name: 'Editor draft' })
    fireEvent.change(draft, { target: { value: 'unsaved code' } })
    const user = userEvent.setup()
    await user.type(screen.getByRole('combobox'), 'Default Unit')
    await user.click(
      await screen.findByRole('option', { name: /project.*default unit/i })
    )
    const query = new URLSearchParams(router.entry.search)
    expect(query.get('pool')).toBe('existing')
    expect(query.getAll('tag')).toEqual(['one', 'two'])
    expect(query.get('settings')).toBe('project')
    expect(router.entry.hash).toBe('#defaultUnit')
    expect(screen.getByRole('textbox', { name: 'Editor draft' })).toBe(draft)
    expect(draft).toHaveValue('unsaved code')
    await user.clear(screen.getByRole('combobox'))
    await user.type(screen.getByRole('combobox'), 'Default Unit')
    await user.click(
      await screen.findByRole('option', { name: /project.*default unit/i })
    )
    expect(load).toHaveBeenCalledTimes(1)
    await act(() => router!.refresh())
    expect(load).toHaveBeenCalledTimes(2)
  }
)

it.each([
  ['Default Unit', 'click'],
  ['Variables', '{Escape}'],
  ['zzMissQCC', '{Enter}'],
  ['Default Unit', '{ArrowDown}{Enter}'],
])('clears %s when search closes via %s', async (term, key) => {
  registry = new Registry()
  router = testNavigation([
    {
      path: '*',
      element: (
        <SettingsNavigation>
          <SettingsSearchBar hasOpenProject />
        </SettingsNavigation>
      ),
    },
  ])
  render(<TestView router={router} />)
  const user = userEvent.setup()
  const input = screen.getByRole('combobox')
  await user.click(input)
  await user.keyboard('{ArrowDown}')
  const count = screen.getAllByRole('option').length
  await user.keyboard(term)
  const hits = screen.queryAllByRole('option').length
  expect(hits).toBeLessThan(count)
  if (key === 'click') {
    const row = screen.getByRole('option', { name: /project.*default unit/i })
    fireEvent.blur(input, { relatedTarget: row })
    expect(screen.getAllByRole('option')).toHaveLength(hits)
    await user.click(row)
    expect(router.entry.search).toBe('?settings=project')
    expect(router.entry.hash).toBe('#defaultUnit')
  } else {
    await user.keyboard(key)
  }
  expect(input).toHaveValue('')
  await user.keyboard('{ArrowDown}')
  expect(screen.queryAllByRole('option')).toHaveLength(count)
})

it('links a registered plugin search result to its actual toggle row', async () => {
  registry = new Registry()
  await registry.configure([
    ...createZdsPlugin({
      id: 'first',
      title: 'First plugin',
      description: 'Another extension',
      items: [],
    }),
    ...createZdsPlugin({
      id: 'sample-plugin',
      title: 'Sample plugin',
      description: 'Test extension',
      items: [],
      defaultSetting: 'off',
      activationSetting: { category: 'plugins', settingName: 'customKey' },
    }),
    ...createZdsPlugin({
      id: 'hidden',
      title: 'Hidden plugin',
      description: 'Unavailable extension',
      items: [],
      activationSetting: {
        category: 'plugins',
        settingName: 'hidden',
        hideOnPlatform: 'both',
      },
    }),
  ])
  settings = createSettings(registry.get(settingsFacet))
  router = testNavigation([
    {
      path: '*',
      element: (
        <>
          <SettingsNavigation>
            <SettingsSearchBar hasOpenProject />
          </SettingsNavigation>
          <PluginsList />
        </>
      ),
    },
  ])
  render(<TestView router={router} />)
  const user = userEvent.setup()
  const search = screen.getByRole('combobox')
  await user.type(search, 'Named Views')
  expect(
    screen.queryByRole('option', { name: /project.*named views/i })
  ).toBeNull()
  await user.clear(search)
  expect(screen.getAllByRole('checkbox')).toHaveLength(2)
  expect(screen.getByRole('checkbox', { name: 'First plugin' })).toBeChecked()
  await user.type(search, 'plugin')
  await screen.findByRole('option', { name: /plugins.*first plugin/i })
  expect(screen.queryByRole('option', { name: /hidden plugin/i })).toBeNull()
  await user.click(
    await screen.findByRole('option', { name: /plugins.*sample plugin/i })
  )
  expect(router.entry.search).toBe('?settings=plugins')
  const checkbox = screen.getByRole('checkbox', { name: 'Sample plugin' })
  expect(document.getElementById(router.entry.hash.slice(1))).toContainElement(
    checkbox
  )
  expect(checkbox).not.toBeChecked()
  checkbox.focus()
  await user.keyboard(' ')
  expect(send).toHaveBeenCalledExactlyOnceWith({
    type: 'set.plugins.customKey',
    data: { level: 'user', value: true },
  })
})

it.each([
  ['App version', 'user', 'about'],
  ['Reset Layout', 'user', 'resets'],
  ['Reset Project-Level Settings', 'project', 'resets'],
])('opens the page for %s', async (query, level, id) => {
  registry = new Registry()
  router = testNavigation([
    {
      path: '*',
      element: (
        <SettingsNavigation>
          <SettingsSearchBar hasOpenProject={level === 'project'} />
        </SettingsNavigation>
      ),
    },
  ])
  render(<TestView router={router} />)
  const user = userEvent.setup()
  await user.type(screen.getByRole('combobox'), query)
  await user.keyboard('{Enter}')
  expect(router.entry.search).toBe('?settings=' + level)
  expect(router.entry.hash).toBe('#settings-' + id)
  expect(send).not.toHaveBeenCalled()
})

it.each([
  ['System prompt', 'zookeeperInstructions'],
  ['Allow proactive Workspace changes', 'zookeeperWorkspaces'],
])('only offers %s when the editor has an account', async (title, id) => {
  registry = new Registry()
  router = testNavigation([
    {
      path: '*',
      element: (
        <SettingsNavigation>
          <SettingsSearchBar hasOpenProject />
        </SettingsNavigation>
      ),
    },
  ])
  render(<TestView router={router} />)
  const user = userEvent.setup()
  await user.type(screen.getByRole('combobox'), title)
  const result = () =>
    screen.queryByRole('option', { name: new RegExp(title, 'i') })
  expect(result()).toBeNull()
  act(() => {
    account.value = { id: 'test' }
  })
  expect(result()).toBeVisible()
  act(() => {
    account.value = undefined
  })
  expect(result()).toBeNull()
  act(() => {
    account.value = { id: 'test' }
  })
  await user.click(screen.getByRole('option', { name: new RegExp(title, 'i') }))
  expect(router.entry.search).toBe('?settings=user')
  expect(router.entry.hash).toBe('#' + id)
})
