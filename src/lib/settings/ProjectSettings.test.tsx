import { Link } from '@src/lib/navigation/NavigationView'
import {
  testNavigation,
  TestNavigation,
  TestDialog,
  TestView,
} from '@src/test-setup/navigation'
import { SettingsFieldInput } from '@src/lib/settings/components/SettingsFieldInput'
import { Setting } from '@src/lib/settings/Setting'
import { signal } from '@preact/signals-core'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { ProjectSettings } from '@src/lib/settings/ProjectSettings'
import { Settings } from '@src/routes/Settings'
import { settingsLink } from '@src/lib/settings/navigation'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Registry } from 'plankton'
import { afterEach, expect, it, vi } from 'vitest'

const save = vi.fn()
let registry: Registry
let legacyProject:
  | {
      projectIORefSignal: ReturnType<
        typeof signal<{ path: string; readWriteAccess: boolean }>
      >
    }
  | undefined
let allowLegacyProject = false
vi.mock('@src/lib/boot', () => ({
  useApp: () => ({
    registry,
    settings: { send: save, useSettings: () => ({}) },
    get project() {
      if (!allowLegacyProject)
        throw new Error('The new screen accessed the legacy project')
      return legacyProject
    },
  }),
}))
vi.mock('@src/lib/settings/components/AllSettingsFields', () => ({
  AllSettingsFields: ({
    level,
    projectReadOnly,
  }: {
    level: string
    projectReadOnly?: boolean
  }) => (
    <div>
      <p>Editing {level} settings</p>
      <SettingsFieldInput
        category="projects"
        settingName="defaultProjectName"
        settingsLevel="user"
        setting={
          new Setting<unknown>({
            defaultValue: 'Project',
            validate: () => true,
          })
        }
      />
      <button disabled={level === 'project' && projectReadOnly}>
        Change setting
      </button>
    </div>
  ),
}))
vi.mock('@src/lib/settings/components/AllKeybindingsFields', () => ({
  AllKeybindingsFields: () => <p>Custom keybindings</p>,
}))
vi.mock('@src/lib/settings/components/PluginList', () => ({
  PluginsList: () => <p>Installed plugins</p>,
}))
vi.mock('@src/lib/settings/components/SettingsSearchBar', () => ({
  SettingsSearchBar: () => null,
}))

afterEach(async () => {
  cleanup()
  save.mockClear()
  await registry?.dispose()
  allowLegacyProject = false
  legacyProject = undefined
})

it('uses captured project settings without reading a legacy project or modeling singleton', async () => {
  registry = new Registry()
  const session: OpenProjectSession = {
    signal: new AbortController().signal,
    project: signal({
      contents: { path: '/project', name: 'Part', children: [] },
      metadata: { title: 'Part', readWriteAccess: false },
    }),
    files: { readBytes: vi.fn(), read: vi.fn(), write: vi.fn() },
  }
  const selected = signal<OpenProjectSession | undefined>(session)
  const router = testNavigation(
    [{ path: '*', element: <ProjectSettings currentSession={selected} /> }],
    { initialEntries: ['/project/part?pool=existing&settings=project'] }
  )
  render(<TestView router={router} />)
  expect(screen.getByText('Editing project settings')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Change setting' })).toBeDisabled()
  expect(screen.getByText('This project')).toBeVisible()
  fireEvent.click(screen.getByText('User'))
  expect(screen.getByRole('button', { name: 'Change setting' })).toBeEnabled()
  fireEvent.click(screen.getByText('Keybindings'))
  expect(screen.getByText('Custom keybindings')).toBeVisible()
  expect(new URLSearchParams(router.entry.search).get('pool')).toBe('existing')
  fireEvent.click(screen.getByText('Plugins'))
  expect(screen.getByText('Installed plugins')).toBeVisible()
  act(() => {
    selected.value = undefined
  })
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(session.files.write).not.toHaveBeenCalled()
  router.dispose()
})

it('keeps Home settings independent of an old project', () => {
  registry = new Registry()
  allowLegacyProject = true
  legacyProject = {
    projectIORefSignal: signal({
      path: '/projects/Legacy',
      readWriteAccess: true,
    }),
  }
  render(
    <TestNavigation initialEntries={['/home?settings=project']}>
      <Settings />
    </TestNavigation>
  )
  expect(screen.queryByText('This project')).not.toBeInTheDocument()
  expect(screen.queryByText('Editing project settings')).not.toBeInTheDocument()
})

it.each(['Close', 'Back'])(
  'returns to the original visit on %s and restores the last section on Forward',
  async (action) => {
    registry = new Registry()
    const initial = {
      pathname: '/home',
      search: '?workspace=design&tag=a&tag=b',
      state: { workspaceTabId: 'home:prompt', designDraft: true },
    }
    const router = testNavigation(
      [
        {
          path: '/home',
          element: (
            <>
              <TestDialog />
              <Link
                {...settingsLink(initial, {
                  tab: 'user',
                  target: 'workspaces',
                })}
              >
                Manage Workspaces
              </Link>
            </>
          ),
          dialogs: { settings: <Settings /> },
        },
      ],
      { initialEntries: [initial] }
    )
    const original = router.entry.key
    render(<TestView router={router} />)
    fireEvent.click(screen.getByText('Manage Workspaces'))
    expect(router.entry.hash).toBe('#workspaces')
    fireEvent.click(await screen.findByText('Plugins'))
    fireEvent.click(screen.getByText('Keybindings'))
    fireEvent.click(screen.getByText('User'))
    expect(router.entry.search).toBe(
      '?workspace=design&tag=a&tag=b&settings=user'
    )
    expect(router.entry.hash).toBe('')
    const field = screen.getByTestId('projects-defaultProjectName')
    field.focus()
    fireEvent.change(field, { target: { value: 'Workbench' } })
    if (action === 'Close')
      fireEvent.click(screen.getByRole('button', { name: 'Close settings' }))
    else await act(() => router.navigate(-1))
    await screen.findByText('Manage Workspaces')
    expect(save).toHaveBeenCalledExactlyOnceWith({
      type: 'set.projects.defaultProjectName',
      data: { level: 'user', value: 'Workbench' },
    })
    expect(router.entry).toMatchObject({ ...initial, key: original })
    await act(() => router.navigate(1))
    expect(await screen.findByText('Editing user settings')).toBeVisible()
    expect(router.entry.state).toMatchObject(initial.state)
    router.dispose()
  }
)

it('closes a direct Settings link in place over the same job', async () => {
  registry = new Registry()
  const job = '26ff3cf1-6ba5-4794-a7b6-6b0780f076de'
  const search = '?workspace=manufacture&job=' + job
  const router = testNavigation(
    [
      {
        path: '/home',
        element: (
          <>
            <p>Job</p>
            <TestDialog />
          </>
        ),
        dialogs: { settings: <Settings /> },
      },
    ],
    { initialEntries: ['/home' + search + '&settings=plugins#%ZZ'] }
  )
  render(<TestView router={router} />)
  expect(screen.getByText('Installed plugins')).toBeVisible()
  fireEvent.click(screen.getByText('Keybindings'))
  fireEvent.click(screen.getByRole('button', { name: 'Close settings' }))
  await screen.findByText('Job')
  expect(router.action).toBe('REPLACE')
  expect(router.entry).toMatchObject({
    pathname: '/home',
    search,
    hash: '',
  })
  expect(router.entry.state?.settings).toBeUndefined()
  router.dispose()
})
