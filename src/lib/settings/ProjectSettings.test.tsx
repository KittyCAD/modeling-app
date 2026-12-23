import { signal } from '@preact/signals-core'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { ProjectSettings } from '@src/lib/settings/ProjectSettings'
import { Settings } from '@src/routes/Settings'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Registry } from 'plankton'
import {
  MemoryRouter,
  createMemoryRouter,
  RouterProvider,
} from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'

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
    get project() {
      if (!allowLegacyProject)
        throw new Error('The new screen accessed the legacy project')
      return legacyProject
    },
  }),
}))
vi.mock('@src/lib/settings/components/AllSettingsFields', () => ({
  AllSettingsFields: ({
    searchParamTab,
    projectReadOnly,
  }: {
    searchParamTab: string
    projectReadOnly?: boolean
  }) => (
    <div>
      <p>Editing {searchParamTab} settings</p>
      <button disabled={searchParamTab === 'project' && projectReadOnly}>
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
  const router = createMemoryRouter(
    [{ path: '*', element: <ProjectSettings currentSession={selected} /> }],
    { initialEntries: ['/project/part/settings?pool=existing&tab=project'] }
  )
  render(<RouterProvider router={router} />)
  expect(screen.getByText('Editing project settings')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Change setting' })).toBeDisabled()
  expect(screen.getByText('This project')).toBeVisible()
  fireEvent.click(screen.getByText('User'))
  expect(screen.getByRole('button', { name: 'Change setting' })).toBeEnabled()
  fireEvent.click(screen.getByText('Keybindings'))
  expect(screen.getByText('Custom keybindings')).toBeVisible()
  expect(new URLSearchParams(router.state.location.search).get('pool')).toBe(
    'existing'
  )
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
    <MemoryRouter initialEntries={['/home/settings?tab=project']}>
      <Settings />
    </MemoryRouter>
  )
  expect(screen.queryByText('This project')).not.toBeInTheDocument()
  expect(screen.queryByText('Editing project settings')).not.toBeInTheDocument()
})
