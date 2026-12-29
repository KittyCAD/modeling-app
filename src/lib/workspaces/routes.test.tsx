import {
  dialogs,
  buildDialogUrl,
  buildDialogReturnUrl,
} from '@src/lib/navigation/paths'
import { useNavigation } from '@src/lib/navigation/NavigationView'
import { testNavigation, TestView } from '@src/test-setup/navigation'
import { createWorkspaceRoutes } from '@src/lib/workspaces/routes'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { projectScope } from '@src/lib/projectSession/registry/projectScope'
import { registerScope } from '@src/lib/workspaces/registry/tabScopes'
import { Registry } from 'plankton'
import { workspaceShellInputs } from '@src/lib/workspaces/registry/shellInputs'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'

vi.mock('@src/lib/navigation/useLaunchEffects', () => ({
  useLaunchEffects: () => {},
}))
vi.mock('@src/components/CommandBar/CommandBar', () => ({
  CommandBar: () => null,
}))
vi.mock('@src/components/ErrorPage', () => ({
  ErrorPage: () => <p role="alert">Route failed</p>,
}))
vi.mock('@src/lib/settings/ProjectSettings', () => ({
  ProjectSettings: () => <Dialog name="Settings" />,
}))
vi.mock('@src/routes/Telemetry', () => ({
  Telemetry: () => <Dialog name="Telemetry" />,
}))

vi.mock('@src/lib/workspaces/WorkspaceShell', () => ({
  WorkspaceShell: DraftEditor,
}))

function DraftEditor() {
  const [draft, setDraft] = useState('saved code')
  return (
    <label>
      Editor draft
      <input value={draft} onChange={(event) => setDraft(event.target.value)} />
    </label>
  )
}
function Dialog({ name }: { name: string }) {
  const { navigate } = useNavigation()
  const location = useNavigation().entry
  return (
    <section role="dialog" aria-label={name}>
      <button
        onClick={() =>
          void navigate(
            buildDialogReturnUrl(
              location.pathname,
              name === 'Settings' ? dialogs.settings : dialogs.telemetry,
              location.search
            )
          )
        }
      >
        Close {name}
      </button>
    </section>
  )
}

async function projectInputs() {
  const registry = new Registry()
  onTestFinished(() => registry.dispose())
  await registry.configure([
    registerScope(
      projectScope,
      () => {},
      () => ({
        connect: () => () => {},
        read: () => ({ header: { scopes: [] }, content: null }),
      })
    ),
  ])
  return workspaceShellInputs(registry)
}

let router: ReturnType<typeof testNavigation> | undefined
afterEach(() => {
  cleanup()
  router?.dispose()
  router = undefined
})

it.each([
  '/project/cloud-id',
  '/local/%2Fprojects%2Fpart',
  '/project/cloud-id?pool=existing',
  '/local/%2Fprojects%2Fpart?pool=existing',
])(
  'retains the editor and loaded project across dialog navigation in %s',
  async (projectUrl) => {
    const initial = new URL(projectUrl, 'https://app.zoo.dev')
    const loader = vi.fn(() => null)
    router = testNavigation(
      createWorkspaceRoutes({
        inputs: await projectInputs(),
      }),
      { loadProject: loader, initialEntries: [projectUrl] }
    )
    render(<TestView router={router} />)
    const editor = await screen.findByRole('textbox', { name: 'Editor draft' })
    fireEvent.change(editor, { target: { value: 'unsaved code' } })
    for (const dialog of ['Settings', 'Telemetry']) {
      await act(() =>
        router!.navigate(
          buildDialogUrl(
            initial.pathname,
            dialog === 'Settings' ? dialogs.settings : dialogs.telemetry,
            initial.search,
            dialog === 'Settings' ? 'user' : undefined
          )
        )
      )
      expect(screen.getByRole('dialog', { name: dialog })).toBeVisible()
      await act(() => router!.navigate(-1))
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      await act(() => router!.navigate(1))
      fireEvent.click(screen.getByRole('button', { name: `Close ${dialog}` }))
      await vi.waitFor(() =>
        expect(router!.entry.pathname + router!.entry.search).toBe(projectUrl)
      )
      expect(screen.getByRole('textbox', { name: 'Editor draft' })).toBe(editor)
      expect(editor).toHaveValue('unsaved code')
      expect(loader).toHaveBeenCalledTimes(1)
    }
    await act(() => router!.refresh())
    expect(loader).toHaveBeenCalledTimes(2)
    await act(() =>
      router!.navigate(projectUrl.replace(/[^/]+$/, 'other-project'))
    )
    expect(loader).toHaveBeenCalledTimes(3)
  }
)

it.each([
  ['/project/cloud-id/settings?tab=keybindings', 'Settings'],
  ['/project/cloud-id/telemetry', 'Telemetry'],
  ['/local/%2Fprojects%2Fpart/settings?tab=plugins', 'Settings'],
  ['/local/%2Fprojects%2Fpart/telemetry', 'Telemetry'],
])('opens %s directly and returns to the same project', async (url, dialog) => {
  const loader = vi.fn(() => null)
  router = testNavigation(
    createWorkspaceRoutes({
      inputs: await projectInputs(),
    }),
    { loadProject: loader, initialEntries: [url] }
  )
  render(<TestView router={router} />)
  expect(await screen.findByRole('dialog', { name: dialog })).toBeVisible()
  const editor = screen.getByRole('textbox', { name: 'Editor draft' })
  fireEvent.change(editor, { target: { value: 'unsaved code' } })
  fireEvent.click(screen.getByRole('button', { name: `Close ${dialog}` }))
  await vi.waitFor(() =>
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  )
  expect(router.entry.pathname).toBe(
    url.replace(/\/(settings|telemetry).*$/, '')
  )
  expect(screen.getByRole('textbox', { name: 'Editor draft' })).toBe(editor)
  expect(editor).toHaveValue('unsaved code')
  expect(loader).toHaveBeenCalledTimes(1)
})
